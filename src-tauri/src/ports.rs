//! The ports the programs of the terminals listen on: a server that was just started
//! is found without looking for its address in what it printed.

use std::collections::{BTreeSet, HashMap};

use serde::Serialize;

/// A port a program of a terminal listens on.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenPort {
    /// The terminal, as the core names it.
    pub id: u32,
    pub port: u16,
}

/// The ports of each terminal, each one once: a server listens on several addresses.
///
/// `owners` gives the terminal each process runs in, and `listening` pairs a process
/// with a port.
pub fn of_sessions(owners: &HashMap<u32, u32>, listening: &[(u32, u16)]) -> Vec<OpenPort> {
    listening
        .iter()
        .filter_map(|(pid, port)| owners.get(pid).map(|id| OpenPort { id: *id, port: *port }))
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}

/// The ports each terminal listens on now.
pub fn open(roots: &[(u32, u32)]) -> Vec<OpenPort> {
    // no terminal, nothing to ask the system
    if roots.is_empty() {
        return Vec::new();
    }

    of_sessions(&crate::memory::owners(roots), &listening())
}

/// Every process that listens for TCP connections, with its port.
#[cfg(windows)]
fn listening() -> Vec<(u32, u16)> {
    use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6};

    let mut found = table(u32::from(AF_INET), |bytes| {
        rows::<windows_sys::Win32::NetworkManagement::IpHelper::MIB_TCPROW_OWNER_PID>(bytes)
            .iter()
            .map(|row| (row.dwOwningPid, port_of(row.dwLocalPort)))
            .collect()
    });

    found.extend(table(u32::from(AF_INET6), |bytes| {
        rows::<windows_sys::Win32::NetworkManagement::IpHelper::MIB_TCP6ROW_OWNER_PID>(bytes)
            .iter()
            .map(|row| (row.dwOwningPid, port_of(row.dwLocalPort)))
            .collect()
    }));

    found
}

/// A port as the system writes it: in the order of the network, in the low half.
#[cfg(windows)]
fn port_of(written: u32) -> u16 {
    u16::from_be(written as u16)
}

/// The rows of a table of the system: how many there are, and one after the other.
/// Both kinds of row are made of 32-bit numbers and bytes, and follow the count.
#[cfg(windows)]
fn rows<T>(buffer: &[u32]) -> &[T] {
    let Some((count, rest)) = buffer.split_first() else {
        return &[];
    };
    let held = std::mem::size_of_val(rest) / std::mem::size_of::<T>();

    // SAFETY: the rows are plain numbers aligned to 4 bytes, as the buffer is, and no
    // more of them are read than fit in it
    unsafe { std::slice::from_raw_parts(rest.as_ptr().cast(), held.min(*count as usize)) }
}

#[cfg(windows)]
fn table(family: u32, read: impl Fn(&[u32]) -> Vec<(u32, u16)>) -> Vec<(u32, u16)> {
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, TCP_TABLE_OWNER_PID_LISTENER,
    };

    let mut buffer = vec![0u32; 4 * 1024];

    // the table may grow between the call that sizes it and the one that fills it
    for _ in 0..4 {
        let mut size = (buffer.len() * 4) as u32;
        // SAFETY: the buffer is ours, and its true size is given
        let status = unsafe {
            GetExtendedTcpTable(
                buffer.as_mut_ptr().cast(),
                &mut size,
                0,
                family,
                TCP_TABLE_OWNER_PID_LISTENER,
                0,
            )
        };

        if status == 0 {
            return read(&buffer);
        }

        buffer.resize(size as usize / 4 + 1024, 0);
    }

    Vec::new()
}

/// Every process of the person that listens for TCP connections, with its port.
#[cfg(not(windows))]
fn listening() -> Vec<(u32, u16)> {
    std::process::Command::new("lsof")
        .args(["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"])
        .output()
        .map(|output| parse_lsof(&String::from_utf8_lossy(&output.stdout)))
        .unwrap_or_default()
}

/// Reads what `lsof -Fpn` prints: a line `p` for each process, and under it a line `n`
/// for each address.
#[cfg(any(test, not(windows)))]
fn parse_lsof(text: &str) -> Vec<(u32, u16)> {
    let mut pid = 0;
    let mut found = Vec::new();

    for line in text.lines() {
        if let Some(told) = line.strip_prefix('p') {
            pid = told.parse().unwrap_or(0);
        } else if let Some(port) = line
            .strip_prefix('n')
            .and_then(|address| address.rsplit(':').next())
            .and_then(|port| port.parse().ok())
        {
            found.push((pid, port));
        }
    }

    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_port_is_of_the_terminal_its_process_runs_in_and_is_told_once() {
        let owners = HashMap::from([(10, 1), (11, 1), (20, 2)]);
        let listening = [(11, 5173), (11, 5173), (20, 3000), (99, 445)];

        assert_eq!(
            of_sessions(&owners, &listening),
            [OpenPort { id: 1, port: 5173 }, OpenPort { id: 2, port: 3000 }]
        );
    }

    #[test]
    fn a_port_this_process_opens_is_found() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();

        // not every machine that is not Windows has `lsof`
        if cfg!(windows) {
            assert!(listening().contains(&(std::process::id(), port)));
        }
    }

    #[test]
    fn what_lsof_prints_is_read() {
        assert_eq!(
            parse_lsof("p42\nf9\nn127.0.0.1:5173\nn[::1]:5173\np7\nn*:80\n"),
            [(42, 5173), (42, 5173), (7, 80)]
        );
    }
}
