//! Hermes' sessions, read from its own database on the machine it runs on: which one a process is in (see `session`) and the
//! messages of one (see `rows`). Hermes keeps one SQLite file for each profile, `state.db` in the profile's folder; its
//! sign-ins are kept elsewhere. The file is opened read-only and only the columns listed in `store` can be read.

pub mod rows;
pub mod session;
mod store;
