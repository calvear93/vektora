//! A thread for a driver that waits where it is called (SQLite, ODBC): what it keeps stays in
//! it, and is asked from any other.

use std::sync::mpsc;

use tokio::sync::oneshot;

use super::error::DbError;

/// What a thread is given to do with what it keeps.
type Job<T> = Box<dyn FnOnce(&mut T) + Send>;

/// Something that stays in a thread of its own, and is asked from any other.
pub(super) struct Worker<T: 'static> {
    jobs: mpsc::Sender<Job<T>>,
}

impl<T: 'static> Worker<T> {
    /// Starts a thread with what `make` gives, and something of it that may be used from
    /// outside.
    pub async fn start<H: Send + 'static>(
        make: impl FnOnce() -> Result<(T, H), DbError> + Send + 'static,
    ) -> Result<(Self, H), DbError> {
        let (jobs, asked) = mpsc::channel::<Job<T>>();
        let (made, is_made) = oneshot::channel();

        std::thread::Builder::new()
            .name("database".into())
            .spawn(move || match make() {
                Ok((mut kept, handle)) => {
                    // who asked is not there any more, or it is dropped: it ends
                    if made.send(Ok(handle)).is_ok() {
                        while let Ok(job) = asked.recv() {
                            job(&mut kept);
                        }
                    }
                }
                Err(error) => {
                    let _ = made.send(Err(error));
                }
            })
            .map_err(|error| DbError::connect(format!("a thread could not be started: {error}")))?;

        let handle = is_made
            .await
            .map_err(|_| DbError::connect("the driver ended without an answer"))??;

        Ok((Self { jobs }, handle))
    }

    /// Does something with what is kept, in its thread.
    pub async fn ask<R: Send + 'static>(
        &self,
        job: impl FnOnce(&mut T) -> Result<R, DbError> + Send + 'static,
    ) -> Result<R, DbError> {
        let over = || DbError::lost("the driver ended");
        let (done, is_done) = oneshot::channel();

        self.jobs
            .send(Box::new(move |kept| {
                let _ = done.send(job(kept));
            }))
            .map_err(|_| over())?;

        is_done.await.map_err(|_| over())?
    }
}
