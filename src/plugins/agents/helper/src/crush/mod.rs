//! Crush's sessions, read from its own database on the machine it runs on: which one a process is in (see `session`) and the
//! messages of one (see `rows`). Crush keeps one SQLite file for each project, `crush.db` in the project's data folder; its
//! sign-ins are kept elsewhere. The file is opened read-only and only the columns listed in `store` can be read.

mod files;
pub mod rows;
pub mod session;
mod store;
