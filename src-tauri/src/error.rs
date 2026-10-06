use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Trash(#[from] trash::Error),
    #[error(transparent)]
    Git(#[from] git2::Error),
    #[error(transparent)]
    Watch(#[from] notify_debouncer_full::notify::Error),
    #[error("{0}")]
    Msg(String),
}

/// Commands surface errors to the UI as plain strings.
impl Serialize for Error {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;
