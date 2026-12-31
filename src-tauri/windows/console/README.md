# The console of Windows, a newer one

`conpty.dll` and `OpenConsole.exe` (x64) are the official build of the console of Windows that
Microsoft gives for apps to bring with them: the package
[`Microsoft.Windows.Console.ConPTY`](https://www.nuget.org/packages/Microsoft.Windows.Console.ConPTY)
`1.25.261109001`, of [microsoft/terminal](https://github.com/microsoft/terminal), under the MIT
license. Both are signed by Microsoft, and are here as they came.

`portable-pty` uses them when they are beside the program, and the console of the system when they
are not. The one of the system counts a letter and its accent written apart as two columns, a flag as
four and a family as eight; the terminal and the programs count one, two and two. A row that fits for
them does not fit for it, and all that is under it ends a row away: the text a person writes to Claude
was drawn over the line above it.

| File | SHA-256 |
| --- | --- |
| `conpty.dll` | `e971856f89748dc3b458125e9afdd79b5e9574a7c937676116d3cbbd3b71f492` |
| `OpenConsole.exe` | `b17e48b07ef153b420f0a6e178bacd31fb4c3390e21ae746586213fc0719a775` |

To take a newer one: download the package, check its signature, replace the two files and this table,
and run `e2e/claude-box-real-check.mjs`.
