import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.PrintStream;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.Charset;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.Driver;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.SQLWarning;
import java.sql.Statement;
import java.sql.Types;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Properties;
import java.util.ServiceLoader;
import java.util.TreeMap;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;

/**
 * One session of a database by its JDBC driver, for Vektora: it is told what to do by its
 * input and answers by its output, in the shape `src/db/jdbc.rs` has. It ends when who
 * started it does, for its input ends then. For Java 8 and later, with nothing but the JDK.
 *
 * <p>After a change: `node scripts/build-jdbc-bridge.mjs`.
 */
public final class Bridge {
	private static final Charset UTF8 = Charset.forName("UTF-8");
	/** The bytes a value that is not text begins with, that are shown. */
	private static final int SHOWN_BYTES = 32;

	private final DataInputStream in;
	private final DataOutputStream out;
	private Connection connection;
	private boolean isPostgres;
	private boolean isMySql;

	/** How another connection is opened, and which one this is for MySQL: it stops a query. */
	private Driver driver;
	private String address;
	private Properties properties;
	private String mySqlId;

	/** What is running, for who stops it from the other thread. */
	private volatile Statement running;
	private volatile int asked;
	private volatile int stopped = -1;

	private Bridge(InputStream in, FileOutputStream out) {
		this.in = new DataInputStream(new BufferedInputStream(in));
		this.out = new DataOutputStream(new BufferedOutputStream(out, 64 * 1024));
	}

	public static void main(String[] args) {
		FileOutputStream out = new FileOutputStream(FileDescriptor.out);

		// a driver that prints would break what is said
		System.setOut(new PrintStream(new FileOutputStream(FileDescriptor.err), true));
		new Bridge(System.in, out).serve();
	}

	/** Something that was asked for, with its texts. */
	private static final class Ask {
		final int id;
		final char what;
		final String[] texts;

		Ask(int id, char what, String[] texts) {
			this.id = id;
			this.what = what;
			this.texts = texts;
		}
	}

	private void serve() {
		final BlockingQueue<Ask> asks = new LinkedBlockingQueue<Ask>();
		Thread worker = new Thread("asks") {
			@Override
			public void run() {
				work(asks);
			}
		};

		worker.setDaemon(true);
		worker.start();

		try {
			while (true) {
				Ask ask = read();

				if (ask.what == 'X') stop(ask.id);
				else asks.add(ask);
			}
		} catch (IOException over) {
			// who asks is gone, and a driver may be waiting for ever
			Runtime.getRuntime().halt(0);
		}
	}

	private Ask read() throws IOException {
		int id = in.readInt();
		char what = (char) in.readUnsignedByte();
		int count = in.readInt();

		if (count < 0 || count > 100_000) throw new EOFException();

		String[] texts = new String[count];

		for (int index = 0; index < count; index++) {
			int size = in.readInt();

			if (size < 0) continue;

			byte[] bytes = new byte[size];

			in.readFully(bytes);
			texts[index] = new String(bytes, UTF8);
		}

		return new Ask(id, what, texts);
	}

	/** Stops an ask: the one that runs, or one that has not begun. */
	private void stop(int id) {
		stopped = Math.max(stopped, id);

		final Statement one = running;

		if (one == null || asked != id) return;

		// a driver may wait here as well
		Thread stops = new Thread("stop") {
			@Override
			public void run() {
				try {
					if (mySqlId == null) one.cancel();
					else killMySql();
				} catch (Throwable ignored) {
					// it may have ended, or its driver does not know how
				}
			}
		};

		stops.setDaemon(true);
		stops.start();
	}

	/** Its driver takes a query that gives rows for one that ended, and does not stop it. */
	private void killMySql() throws SQLException {
		Connection other = driver.connect(address, properties);

		try {
			other.createStatement().execute("KILL QUERY " + mySqlId);
		} finally {
			other.close();
		}
	}

	private void work(BlockingQueue<Ask> asks) {
		while (true) {
			try {
				Ask ask = asks.take();

				asked = ask.id;
				try {
					if (stopped >= ask.id) throw new SQLException("it was stopped", "57014");

					answer(ask);
					out.writeByte('.');
				} catch (IOException gone) {
					throw gone;
				} catch (Throwable error) {
					tell(error);
				} finally {
					running = null;
				}
				out.flush();
			} catch (InterruptedException over) {
				return;
			} catch (IOException gone) {
				Runtime.getRuntime().halt(0);
			}
		}
	}

	private void answer(Ask ask) throws Exception {
		String[] with = ask.texts;

		switch (ask.what) {
			case 'O':
				open(with);
				break;
			case 'R':
				run(ask.id, with);
				break;
			case 'I':
				DatabaseMetaData about = connection.getMetaData();

				row(
					about.getDatabaseProductName(),
					about.getDatabaseProductVersion(),
					about.getDriverName(),
					about.getDriverVersion()
				);
				break;
			case 'C':
				list(connection.getMetaData().getCatalogs(), "TABLE_CAT");
				break;
			case 'S':
				schemas(with[0]);
				break;
			case 'T':
				list(
					connection.getMetaData().getTables(with[0], like(with[1]), "%", null),
					"TABLE_TYPE", "TABLE_NAME", "TABLE_SCHEM"
				);
				break;
			case 'P':
				list(
					connection.getMetaData().getProcedures(with[0], like(with[1]), "%"),
					"PROCEDURE_NAME", "PROCEDURE_SCHEM"
				);
				break;
			case 'F':
				list(
					connection.getMetaData().getFunctions(with[0], like(with[1]), "%"),
					"FUNCTION_NAME", "FUNCTION_SCHEM"
				);
				break;
			case 'D':
				list(
					connection
						.getMetaData()
						.getColumns(with[0], like(with[1]), with[2] == null ? "%" : like(with[2]), "%"),
					"TABLE_SCHEM", "TABLE_NAME", "COLUMN_NAME", "TYPE_NAME", "COLUMN_SIZE",
					"DECIMAL_DIGITS", "DATA_TYPE", "NULLABLE", "COLUMN_DEF"
				);
				break;
			case 'K':
				list(
					connection.getMetaData().getPrimaryKeys(with[0], with[1], with[2]),
					"COLUMN_NAME"
				);
				break;
			case 'G':
				list(
					connection.getMetaData().getImportedKeys(with[0], with[1], with[2]),
					"FKCOLUMN_NAME", "PKTABLE_CAT", "PKTABLE_SCHEM", "PKTABLE_NAME", "PKCOLUMN_NAME"
				);
				break;
			case 'N':
				list(
					connection.getMetaData().getIndexInfo(with[0], with[1], with[2], false, true),
					"INDEX_NAME", "COLUMN_NAME", "NON_UNIQUE"
				);
				break;
			default:
				throw new SQLException("it is not known what `" + ask.what + "` is");
		}
	}

	/** A name with nothing in it that a pattern would take for its own. */
	private String like(String name) throws SQLException {
		if (name == null) return null;

		String escape = connection.getMetaData().getSearchStringEscape();

		if (escape == null || escape.isEmpty()) return name;

		return name
			.replace(escape, escape + escape)
			.replace("_", escape + "_")
			.replace("%", escape + "%");
	}

	/**
	 * Opens the session: the class of the driver, its address, the file of who signs besides
	 * the ones this machine trusts (empty for only them, none when nothing is checked),
	 * whether it only reads, what is run first, how many jars there are, the jars, and the
	 * properties, each with its value.
	 */
	private void open(String[] with) throws Exception {
		String driverClass = with[0];

		address = with[1];

		if (with[2] != null) trust(with[2]);

		int jars = Integer.parseInt(with[5]);
		URL[] from = new URL[jars];

		for (int index = 0; index < jars; index++)
			from[index] = new File(with[6 + index]).toURI().toURL();

		ClassLoader loader = new URLClassLoader(from, Bridge.class.getClassLoader());

		Thread.currentThread().setContextClassLoader(loader);

		properties = new Properties();

		for (int index = 6 + jars; index + 1 < with.length; index += 2)
			properties.setProperty(with[index], with[index + 1]);

		isPostgres = address.startsWith("jdbc:postgresql:");
		isMySql = address.startsWith("jdbc:mysql:") || address.startsWith("jdbc:mariadb:");
		driver = driver(loader, driverClass, address);
		connection = driver.connect(address, properties);
		if (connection == null)
			throw new SQLException("the driver does not take the address", "IM002");
		if ("1".equals(with[3]))
			try {
				connection.setReadOnly(true);
			} catch (SQLException ignored) {
				// it is only a hint, for most
			}
		if (isMySql) {
			ResultSet id = connection.createStatement().executeQuery("SELECT CONNECTION_ID()");

			id.next();
			mySqlId = String.valueOf(id.getLong(1));
			id.close();
		}
		if (with[4] != null) {
			Statement first = connection.createStatement();

			try {
				first.execute(with[4]);
			} finally {
				first.close();
			}
		}
	}

	private static Driver driver(ClassLoader loader, String name, String address) throws Exception {
		if (name != null)
			try {
				return (Driver) Class.forName(name, true, loader).getDeclaredConstructor().newInstance();
			} catch (ClassNotFoundException missing) {
				throw new SQLException("the class " + name + " is not in the jar", "IM003");
			}

		Iterator<Driver> drivers = ServiceLoader.load(Driver.class, loader).iterator();
		List<String> seen = new ArrayList<String>();

		while (drivers.hasNext()) {
			Driver one = drivers.next();

			// the ones of Java itself are of no use here
			if (one.getClass().getClassLoader() != loader) continue;

			seen.add(one.getClass().getName());
			if (one.acceptsURL(address)) return one;
		}

		throw new SQLException(
			seen.isEmpty()
				? "there is no JDBC driver in the jar"
				: "the driver of the jar does not take the address: " + seen,
			"IM002"
		);
	}

	/**
	 * Has every driver trust who this machine does, and an authority besides. They are left in
	 * a file, for that is what every driver knows how to read: it has only certificates, that
	 * are public, and is called by what it has.
	 */
	private static void trust(String pem) throws Exception {
		TreeMap<String, Certificate> all = new TreeMap<String, Certificate>();
		TrustManagerFactory usual = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());

		usual.init((KeyStore) null);
		for (TrustManager one : usual.getTrustManagers())
			if (one instanceof X509TrustManager)
				for (Certificate root : ((X509TrustManager) one).getAcceptedIssuers()) add(all, root);

		if (System.getProperty("os.name").startsWith("Windows")) {
			KeyStore system = KeyStore.getInstance("Windows-ROOT");

			system.load(null, null);
			for (String name : Collections.list(system.aliases())) add(all, system.getCertificate(name));
		}
		if (!pem.isEmpty()) {
			InputStream file = new FileInputStream(pem);

			try {
				for (Certificate one : CertificateFactory.getInstance("X.509").generateCertificates(file))
					add(all, one);
			} finally {
				file.close();
			}
		}

		MessageDigest sum = MessageDigest.getInstance("SHA-256");
		KeyStore store = KeyStore.getInstance("PKCS12");
		char[] word = "vektora".toCharArray();

		store.load(null, null);
		for (Map.Entry<String, Certificate> one : all.entrySet()) {
			sum.update(one.getValue().getEncoded());
			store.setCertificateEntry(one.getKey(), one.getValue());
		}

		File kept = new File("trust-" + hex(sum.digest()).substring(0, 16) + ".p12").getAbsoluteFile();

		if (!kept.isFile()) {
			File beside = File.createTempFile("trust-", ".new", kept.getParentFile());
			FileOutputStream to = new FileOutputStream(beside);

			try {
				store.store(to, word);
			} finally {
				to.close();
			}
			// another one may have left the same at the same time
			if (!beside.renameTo(kept)) beside.delete();
		}
		System.setProperty("javax.net.ssl.trustStore", kept.getPath());
		System.setProperty("javax.net.ssl.trustStoreType", "PKCS12");
		System.setProperty("javax.net.ssl.trustStorePassword", new String(word));
	}

	private static void add(Map<String, Certificate> all, Certificate one) throws Exception {
		if (one != null) all.put(hex(MessageDigest.getInstance("SHA-256").digest(one.getEncoded())), one);
	}

	private static String hex(byte[] bytes) {
		StringBuilder text = new StringBuilder();

		for (byte one : bytes) text.append(String.format("%02x", one));

		return text.toString();
	}

	private void schemas(String catalog) throws Exception {
		ResultSet rows;

		try {
			rows = connection.getMetaData().getSchemas(catalog, catalog == null ? null : "%");
		} catch (SQLException old) {
			rows = connection.getMetaData().getSchemas();
		} catch (AbstractMethodError old) {
			rows = connection.getMetaData().getSchemas();
		}
		list(rows, "TABLE_SCHEM");
	}

	/** The rows of a catalog, with only the columns that are named. */
	private void list(ResultSet rows, String... names) throws Exception {
		if (rows == null) return;

		try {
			ResultSetMetaData about = rows.getMetaData();
			int[] at = new int[names.length];

			for (int column = 1; column <= about.getColumnCount(); column++)
				for (int index = 0; index < names.length; index++)
					if (names[index].equalsIgnoreCase(about.getColumnLabel(column))) at[index] = column;

			// some drivers only let a row be read from its first column to its last
			String[] whole = new String[about.getColumnCount() + 1];
			String[] row = new String[names.length];

			while (rows.next()) {
				for (int column = 1; column < whole.length; column++) whole[column] = rows.getString(column);
				for (int index = 0; index < names.length; index++) row[index] = whole[at[index]];
				row(row);
			}
		} finally {
			rows.close();
		}
	}

	private void row(String... values) throws IOException {
		out.writeByte('L');
		out.writeInt(values.length);
		for (String value : values) text(value);
	}

	private void text(String value) throws IOException {
		if (value == null) {
			out.writeInt(-1);

			return;
		}

		bytes(value.getBytes(UTF8));
	}

	private void bytes(byte[] value) throws IOException {
		out.writeInt(value.length);
		out.write(value);
	}

	/**
	 * Whether the session is in a transaction of the person, by what the driver of PostgreSQL
	 * knows of it. When it does not say, it may be.
	 */
	private boolean isInTransaction() {
		try {
			Object state = connection.getClass().getMethod("getTransactionState").invoke(connection);

			return !"IDLE".equals(String.valueOf(state));
		} catch (Throwable unknown) {
			return true;
		}
	}

	/** Runs a statement: its text, whether it only reads, the most rows, bytes of a cell, and whether binaries come whole. */
	private void run(int id, String[] with) throws Exception {
		boolean isRead = "1".equals(with[1]);
		int most = Integer.parseInt(with[2]);
		int cell = Integer.parseInt(with[3]);
		boolean isWhole = "1".equals(with[4]);
		// PostgreSQL only gives rows as they are asked for inside a transaction: one of our
		// own, that is not to end the one of the person
		boolean isOwn = isPostgres && isRead && connection.getAutoCommit() && !isInTransaction();

		boolean isDone = false;

		if (isOwn) connection.setAutoCommit(false);
		try {
			Statement statement = connection.createStatement();

			try {
				statement.setEscapeProcessing(false);
			} catch (SQLException ignored) {
				// it has none
			}
			if (isRead && most > 0) statement.setMaxRows(most);
			if (isRead)
				try {
					statement.setFetchSize(isMySql ? Integer.MIN_VALUE : 1000);
				} catch (SQLException ignored) {
					// it is only a hint
				}

			try {
				running = statement;
				if (stopped >= id) throw new SQLException("it was stopped", "57014");

				boolean hasRows = statement.execute(with[0]);

				while (true) {
					if (hasRows) rows(id, statement.getResultSet(), cell, isWhole);
					else {
						int count = statement.getUpdateCount();

						if (count == -1) break;

						out.writeByte('A');
						out.writeLong(count);
					}
					warnings(statement);
					if (stopped >= id) break;
					hasRows = statement.getMoreResults();
				}
				isDone = true;
			} finally {
				running = null;
				statement.close();
			}
		} finally {
			// a function that was read may have written: it stays, as with no transaction
			if (isOwn)
				try {
					if (isDone) connection.commit();
					else connection.rollback();
				} finally {
					connection.setAutoCommit(true);
				}
		}
	}

	private void warnings(Statement statement) throws IOException {
		try {
			SQLWarning one = statement.getWarnings();

			for (int count = 0; one != null && count < 200; count++, one = one.getNextWarning()) {
				out.writeByte('W');
				text(one.getMessage());
			}
			statement.clearWarnings();
		} catch (SQLException ignored) {
			// what else it says is not worth an error
		}
	}

	private void rows(int id, ResultSet rows, int cell, boolean isWhole) throws Exception {
		ResultSetMetaData about = rows.getMetaData();
		int count = about.getColumnCount();
		int[] types = new int[count + 1];
		int row = 0;
		long since = System.currentTimeMillis();

		out.writeByte('H');
		out.writeInt(count);
		for (int column = 1; column <= count; column++) {
			types[column] = about.getColumnType(column);
			text(about.getColumnLabel(column));
			text(about.getColumnTypeName(column));
			out.writeByte(kind(types[column], about, column));
		}

		while (stopped < id && rows.next()) {
			out.writeByte('V');
			for (int column = 1; column <= count; column++) value(rows, column, types[column], cell, isWhole);
			// what is there is seen while the rest comes
			if ((++row & 63) == 0) {
				long now = System.currentTimeMillis();

				if (now - since > 100) {
					out.flush();
					since = now;
				}
			}
		}
		out.writeByte('E');
		if (stopped < id) rows.close();
	}

	private static char kind(int type, ResultSetMetaData about, int column) throws SQLException {
		String name = about.getColumnTypeName(column);

		if (name != null && name.toLowerCase().startsWith("json")) return 'j';

		switch (type) {
			case Types.BOOLEAN:
				return 'b';
			case Types.BIT:
				return about.getPrecision(column) > 1 ? 't' : 'b';
			case Types.TINYINT:
			case Types.SMALLINT:
			case Types.INTEGER:
			case Types.BIGINT:
			case Types.REAL:
			case Types.FLOAT:
			case Types.DOUBLE:
			case Types.NUMERIC:
			case Types.DECIMAL:
				return 'n';
			case Types.DATE:
			case Types.TIME:
			case Types.TIMESTAMP:
			// with a time zone, and the one of SQL Server
			case 2013:
			case 2014:
			case -155:
				return 'd';
			case Types.BINARY:
			case Types.VARBINARY:
			case Types.LONGVARBINARY:
			case Types.BLOB:
				return 'x';
			default:
				return 't';
		}
	}

	/** A value: nothing, yes or no, a text, one that was cut, or something binary. */
	private void value(ResultSet rows, int column, int type, int most, boolean isWhole) throws Exception {
		switch (type) {
			case Types.BIT:
			case Types.BOOLEAN:
				Object is = rows.getObject(column);

				if (is instanceof Boolean) {
					out.writeByte((Boolean) is ? '1' : '0');

					return;
				}
				break;
			case Types.BINARY:
			case Types.VARBINARY:
			case Types.LONGVARBINARY:
			case Types.BLOB:
				binary(rows, column, isWhole);

				return;
			default:
		}

		String text = rows.getString(column);

		if (text == null) {
			out.writeByte('0' - 1);

			return;
		}
		// the parts of a second that nobody wrote
		if (type == Types.TIMESTAMP && text.length() == 21 && text.endsWith(".0"))
			text = text.substring(0, 19);

		byte[] whole = text.getBytes(UTF8);

		if (whole.length <= most) {
			out.writeByte('T');
			bytes(whole);

			return;
		}

		int end = most;

		// a letter is not cut in two
		while (end > 0 && (whole[end] & 0xC0) == 0x80) end--;
		out.writeByte('U');
		out.writeLong(whole.length);
		out.writeInt(end);
		out.write(whole, 0, end);
	}

	private void binary(ResultSet rows, int column, boolean isWhole) throws Exception {
		InputStream from = rows.getBinaryStream(column);

		if (from == null) {
			out.writeByte('0' - 1);

			return;
		}

		ByteArrayOutputStream shown = new ByteArrayOutputStream();
		byte[] part = new byte[8192];
		long size = 0;

		try {
			for (int read = from.read(part); read != -1; read = from.read(part)) {
				int more = isWhole ? read : Math.min(read, SHOWN_BYTES - shown.size());

				if (more > 0) shown.write(part, 0, more);
				size += read;
			}
		} finally {
			from.close();
		}
		out.writeByte('Y');
		out.writeLong(size);
		bytes(shown.toByteArray());
	}

	/** An error: its state, its number, what it says, why, and whether the session is over. */
	private void tell(Throwable error) throws IOException {
		SQLException sql = error instanceof SQLException ? (SQLException) error : null;
		StringBuilder why = new StringBuilder();
		String said = error.getMessage() == null ? error.toString() : error.getMessage();

		for (Throwable one = error.getCause(); one != null && why.length() < 2000; one = one.getCause()) {
			String text = one.toString();

			if (why.indexOf(text) == -1) why.append(why.length() == 0 ? "" : "\n").append(text);
			if (one == one.getCause()) break;
		}
		if (sql != null && sql.getNextException() != null)
			why.append(why.length() == 0 ? "" : "\n").append(sql.getNextException().getMessage());

		boolean isOver = false;

		try {
			isOver = connection == null || connection.isClosed();
		} catch (Throwable unknown) {
			isOver = true;
		}
		if (error instanceof OutOfMemoryError) isOver = true;

		out.writeByte('!');
		text(sql == null ? null : sql.getSQLState());
		out.writeInt(sql == null ? 0 : sql.getErrorCode());
		text(sql == null ? error.toString() : said);
		text(why.length() == 0 ? null : why.toString());
		out.writeByte(isOver ? 1 : 0);
	}
}
