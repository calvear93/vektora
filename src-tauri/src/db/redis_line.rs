//! A command of Redis, as `redis-cli` reads it: words, with quotes around what has blanks.

use super::error::DbError;
use super::risk::{Risk, Verdict};

/// The commands that only read, whatever they are given. Any other is a write.
const READS: &[&str] = &[
    "BITCOUNT", "BITFIELD_RO", "BITPOS", "DBSIZE", "DUMP", "ECHO", "EXISTS", "EXPIRETIME",
    "GEODIST", "GEOHASH", "GEOPOS", "GEORADIUSBYMEMBER_RO", "GEORADIUS_RO", "GEOSEARCH", "GET",
    "GETBIT", "GETRANGE", "HEXISTS", "HEXPIRETIME", "HGET", "HGETALL", "HKEYS", "HLEN", "HMGET",
    "HPEXPIRETIME", "HPTTL", "HRANDFIELD", "HSCAN", "HSTRLEN", "HTTL", "HVALS", "INFO", "KEYS",
    "LASTSAVE", "LCS", "LINDEX", "LLEN", "LOLWUT", "LPOS", "LRANGE", "MGET", "PEXPIRETIME",
    "PING", "PTTL", "RANDOMKEY", "ROLE", "SCAN", "SCARD", "SDIFF", "SELECT", "SINTER",
    "SINTERCARD", "SISMEMBER", "SMEMBERS", "SMISMEMBER", "SORT_RO", "SRANDMEMBER", "SSCAN",
    "STRLEN", "SUBSTR", "SUNION", "TIME", "TTL", "TYPE", "XINFO", "XLEN", "XPENDING", "XRANGE",
    "XREAD", "XREVRANGE", "ZCARD", "ZCOUNT", "ZDIFF", "ZINTER", "ZINTERCARD", "ZLEXCOUNT",
    "ZMSCORE", "ZRANDMEMBER", "ZRANGE", "ZRANGEBYLEX", "ZRANGEBYSCORE", "ZRANK", "ZREVRANGE",
    "ZREVRANGEBYLEX", "ZREVRANGEBYSCORE", "ZREVRANK", "ZSCAN", "ZSCORE", "ZUNION",
    // of the modules that come with it
    "FT._LIST", "FT.AGGREGATE", "FT.EXPLAIN", "FT.INFO", "FT.SEARCH", "JSON.ARRINDEX",
    "JSON.ARRLEN", "JSON.GET", "JSON.MGET", "JSON.OBJKEYS", "JSON.OBJLEN", "JSON.STRLEN",
    "JSON.TYPE", "TS.GET", "TS.INFO", "TS.MGET", "TS.MRANGE", "TS.RANGE", "TS.REVRANGE",
];

/// The ones that read or write by their second word, and the second words that read.
const READS_BY_TWO: &[(&str, &[&str])] = &[
    ("ACL", &["CAT", "WHOAMI"]),
    ("CLIENT", &["GETNAME", "ID", "INFO", "LIST"]),
    (
        "CLUSTER",
        &[
            "COUNTKEYSINSLOT", "GETKEYSINSLOT", "INFO", "KEYSLOT", "MYID", "NODES", "SHARDS",
            "SLOTS",
        ],
    ),
    ("COMMAND", &["COUNT", "DOCS", "GETKEYS", "INFO", "LIST"]),
    ("CONFIG", &["GET"]),
    ("FUNCTION", &["LIST", "STATS"]),
    ("LATENCY", &["DOCTOR", "HISTOGRAM", "HISTORY", "LATEST"]),
    ("MEMORY", &["DOCTOR", "STATS", "USAGE"]),
    ("MODULE", &["LIST"]),
    ("OBJECT", &["ENCODING", "FREQ", "IDLETIME", "REFCOUNT"]),
    ("PUBSUB", &["CHANNELS", "NUMPAT", "NUMSUB", "SHARDCHANNELS", "SHARDNUMSUB"]),
    ("SCRIPT", &["EXISTS"]),
    ("SLOWLOG", &["GET", "LEN"]),
];

/// The ones that turn a connection into something else, that this program does not follow.
const NOT_HERE: &[&str] = &[
    "HELLO", "MONITOR", "PSUBSCRIBE", "PSYNC", "QUIT", "REPLCONF", "RESET", "SSUBSCRIBE",
    "SUBSCRIBE", "SYNC",
];

/// The words of a line. What is between `"` may have `\n` and `\x00`; what is between `'`
/// is as it is, but for `\'`.
pub(super) fn words(line: &str) -> Result<Vec<Vec<u8>>, DbError> {
    let bytes = line.as_bytes();
    let bad = |text: &str| Err(DbError::unsupported(text));
    let mut words = Vec::new();
    let mut at = 0;

    loop {
        while bytes.get(at).is_some_and(u8::is_ascii_whitespace) {
            at += 1;
        }

        let Some(first) = bytes.get(at) else {
            return Ok(words);
        };
        let quote = matches!(first, b'"' | b'\'').then_some(*first);
        let mut word = Vec::new();

        if quote.is_some() {
            at += 1;
        }

        loop {
            let Some(byte) = bytes.get(at).copied() else {
                if quote.is_some() {
                    return bad("a quote is not closed");
                }

                break;
            };

            at += 1;

            match quote {
                None if byte.is_ascii_whitespace() => break,
                None if matches!(byte, b'"' | b'\'') => {
                    return bad("a quote goes at the beginning of a word, or inside others");
                }
                Some(quote) if byte == quote => {
                    if bytes.get(at).is_some_and(|next| !next.is_ascii_whitespace()) {
                        return bad("there has to be a blank after a quote that closes");
                    }

                    break;
                }
                Some(b'"') if byte == b'\\' => {
                    let Some(next) = bytes.get(at).copied() else {
                        return bad("a quote is not closed");
                    };
                    let hex = (next == b'x')
                        .then(|| line.get(at + 1..at + 3))
                        .flatten()
                        .and_then(|digits| u8::from_str_radix(digits, 16).ok());

                    if let Some(hex) = hex {
                        word.push(hex);
                        at += 3;
                    } else {
                        word.push(match next {
                            b'n' => b'\n',
                            b'r' => b'\r',
                            b't' => b'\t',
                            b'b' => 8,
                            b'a' => 7,
                            other => other,
                        });
                        at += 1;
                    }
                }
                Some(b'\'') if byte == b'\\' && bytes.get(at) == Some(&b'\'') => {
                    word.push(b'\'');
                    at += 1;
                }
                _ => word.push(byte),
            }
        }

        words.push(word);
    }
}

fn capitals(word: Option<&Vec<u8>>) -> String {
    word.map(|word| String::from_utf8_lossy(word).to_ascii_uppercase())
        .unwrap_or_default()
}

/// Why a command cannot be sent from here; nothing when it can.
pub(super) fn is_not_here(words: &[Vec<u8>]) -> Option<String> {
    let name = capitals(words.first());

    NOT_HERE
        .contains(&name.as_str())
        .then(|| format!("{name} takes the connection for itself: use redis-cli in a terminal"))
}

/// What a command of Redis may do.
pub(super) fn judge(line: &str) -> Verdict {
    if line.contains('\n') {
        return Verdict::write("it has more than one line");
    }

    let words = match words(line) {
        Ok(words) => words,
        Err(error) => return Verdict::write(error.message),
    };
    let name = capitals(words.first());
    let second = capitals(words.get(1));

    if READS.contains(&name.as_str()) || (name == "COMMAND" && words.len() == 1) {
        return Verdict::read();
    }
    if READS_BY_TWO
        .iter()
        .any(|(first, seconds)| *first == name && seconds.contains(&second.as_str()))
    {
        return Verdict::read();
    }

    // a script may do anything: what it says is looked at for what empties the server
    let is_emptying_script = matches!(name.as_str(), "EVAL" | "EVAL_RO" | "FUNCTION")
        && words.iter().skip(1).any(|word| {
            let script = String::from_utf8_lossy(word).to_ascii_uppercase();

            script.contains("FLUSHALL") || script.contains("FLUSHDB")
        });

    if is_emptying_script {
        return Verdict::new(Risk::Destroys, format!("{name} runs a script that empties the server"));
    }

    // made a copy of another server, it loses all it has
    let is_destroying = ["FLUSHALL", "FLUSHDB", "SHUTDOWN", "FT.DROPINDEX", "REPLICAOF", "SLAVEOF"].contains(&name.as_str())
        || (name == "FUNCTION" && matches!(second.as_str(), "FLUSH" | "DELETE"))
        || (name == "SCRIPT" && second == "FLUSH")
        || (name == "CLUSTER" && matches!(second.as_str(), "RESET" | "FLUSHSLOTS"));

    if is_destroying {
        return Verdict::new(Risk::Destroys, format!("{name} cannot be undone"));
    }

    // the word is not told when it may be a password written in the wrong place
    Verdict::write(if name.len() <= 24 {
        format!("{name} is not known to only read")
    } else {
        "it is not a command this program knows".to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(line: &str) -> Vec<String> {
        words(line)
            .unwrap()
            .iter()
            .map(|word| String::from_utf8_lossy(word).into_owned())
            .collect()
    }

    #[test]
    fn a_line_is_read_as_redis_cli_does() {
        assert_eq!(read("  SET  a\t\"b c\\n\\\"d\\\"\"  'e\\'f\\n' "), ["SET", "a", "b c\n\"d\"", "e'f\\n"]);
        assert_eq!(read("GET ''"), ["GET", ""]);
        assert_eq!(read("GET ñ"), ["GET", "ñ"]);
        assert_eq!(words("GET \"\\x00\\xfF\\xñ\"").unwrap()[1], [0, 255, b'x', 0xc3, 0xb1]);
        for bad in ["GET \"a", "GET 'a", "GET a\"b\"", "GET \"a\"b", "GET \"a\\"] {
            assert!(words(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn only_what_is_known_to_read_passes() {
        let is = |risk: Risk, lines: &[&str]| {
            for line in lines {
                assert_eq!(judge(line).risk, risk, "{line}");
            }
        };

        is(
            Risk::Read,
            &[
                "GET a", "get a", "\"GET\" a", "SCAN 0 MATCH a* COUNT 10", "HGETALL a", "CONFIG GET *",
                "config get *", "OBJECT ENCODING a", "CLIENT LIST", "XINFO STREAM a", "SELECT 2",
                "SORT_RO a", "COMMAND", "INFO", "PING",
            ],
        );
        is(
            Risk::Write,
            &[
                "SET a 1", "DEL a", "UNLINK a", "GETDEL a", "GETEX a EX 1", "SORT a STORE b", "SORT a",
                "CONFIG SET a b", "CONFIG REWRITE", "CONFIG", "CLIENT KILL ID 1", "CLIENT",
                "EVAL 'return 1' 0", "EVALSHA x 0", "FCALL f 0", "GEORADIUS a 1 1 1 m STORE b",
                "BITFIELD a SET u8 0 1", "PFCOUNT a", "XREADGROUP GROUP a b STREAMS c >", "MULTI",
                "DEBUG SLEEP 1", "ACL SETUSER a", "ACL GETUSER a", "AUTH x", "MIGRATE a", "OBJECT",
                "SCRIPT LOAD x", "MODULE LOAD x", "WAIT 1 1", "SUBSCRIBE a", "MONITOR", "", "GET 'a",
                "GET a\nDEL a", "nothing",
            ],
        );
        is(
            Risk::Destroys,
            &["FLUSHALL", "flushdb async", "SHUTDOWN NOSAVE", "FUNCTION FLUSH", "SCRIPT FLUSH"],
        );
        // what empties the server from inside a script, and what makes it a copy of another
        is(
            Risk::Destroys,
            &[
                "EVAL \"return redis.call('flushall')\" 0",
                "EVAL \"redis.call('FLUSHDB')\" 0",
                "REPLICAOF other 6379",
                "SLAVEOF other 6379",
            ],
        );
    }

    #[test]
    fn some_commands_are_not_of_here() {
        assert!(is_not_here(&words("subscribe a").unwrap()).is_some());
        assert!(is_not_here(&words("MONITOR").unwrap()).is_some());
        assert!(is_not_here(&words("GET a").unwrap()).is_none());
    }
}
