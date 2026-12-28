//! goose's sessions, read from its own database on the machine it runs on: which one a process is in (see `session`), the
//! messages of one (see `rows`) and the sessions of a folder to choose from (see `list`). goose keeps every session in one
//! SQLite file, `sessions.db`, which every goose of the person writes; its sign-ins are kept elsewhere. The file is opened
//! read-only and only the columns listed in `store` can be read.

pub mod list;
pub mod rows;
pub mod session;
mod starts;
mod store;
