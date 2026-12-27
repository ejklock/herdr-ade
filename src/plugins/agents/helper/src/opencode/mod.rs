//! OpenCode's sessions, read from its own database on the machine it runs on: which one a terminal shows (see
//! `session`), the messages of one (see `rows`) and the sessions of a folder to choose from (see `list`). OpenCode 2 keeps
//! every session in one SQLite file, which its background server writes while a turn runs. The file is opened read-only and
//! only the columns listed in `store` can be read: the same file holds OpenCode's sign-ins.

pub mod list;
pub mod rows;
pub mod session;
mod store;
