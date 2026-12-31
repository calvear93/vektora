//! When a task is due: a cron expression of five fields, read against the clock of
//! this machine.
//!
//! `minute hour day-of-month month day-of-week`, each a `*`, a number, a range
//! (`1-5`), a list (`0,30`) or a step (`*/15`, `8-18/2`). Sunday is `0` or `7`. When
//! both the day of the month and the day of the week are given, either one will do,
//! as cron has always had it.

use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, Timelike};

/// How far ahead the next time is looked for: a date that comes once in four years
/// (`0 0 29 2 *`) is still found.
const HORIZON_DAYS: i64 = 366 * 5;

/// A cron expression, read: the values each field lets through.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cron {
    minutes: u64,
    hours: u64,
    days: u64,
    months: u64,
    weekdays: u64,
    /// Whether the day of the month and the day of the week were both narrowed.
    either_day: bool,
}

/// Reads one field into the set of values it lets through, as bits.
fn field(text: &str, name: &str, low: u32, high: u32) -> Result<u64, String> {
    let wrong = || format!("`{text}` is not a {name}: {low} to {high}, `*`, `a-b`, `a,b` or `*/n`");
    let number = |digits: &str| {
        digits
            .parse::<u32>()
            .ok()
            .filter(|value| (low..=high).contains(value))
            .ok_or_else(wrong)
    };
    let mut bits = 0_u64;

    for part in text.split(',') {
        let (range, step) = match part.split_once('/') {
            Some((range, step)) => (
                range,
                step.parse::<u32>()
                    .ok()
                    .filter(|step| *step > 0)
                    .ok_or_else(wrong)?,
            ),
            None => (part, 1),
        };
        let (from, to) = match range.split_once('-') {
            _ if range == "*" => (low, high),
            Some((from, to)) => (number(from)?, number(to)?),
            // `5/10` is every tenth from five on
            None if part.contains('/') => (number(range)?, high),
            None => {
                let value = number(range)?;

                (value, value)
            }
        };

        if from > to {
            return Err(wrong());
        }

        for value in (from..=to).step_by(step as usize) {
            bits |= 1 << value;
        }
    }

    Ok(bits)
}

impl Cron {
    /// Reads an expression of five fields.
    pub fn parse(text: &str) -> Result<Self, String> {
        let fields: Vec<&str> = text.split_whitespace().collect();
        let [minute, hour, day, month, weekday] = fields.as_slice() else {
            return Err(
                "a schedule has five fields: minute, hour, day of the month, month, day of the week"
                    .into(),
            );
        };
        let mut weekdays = field(weekday, "day of the week", 0, 7)?;

        // Sunday is 0, and 7 too
        if weekdays & (1 << 7) != 0 {
            weekdays = (weekdays | 1) & !(1 << 7);
        }

        Ok(Self {
            minutes: field(minute, "minute", 0, 59)?,
            hours: field(hour, "hour", 0, 23)?,
            days: field(day, "day of the month", 1, 31)?,
            months: field(month, "month", 1, 12)?,
            weekdays,
            either_day: !day.starts_with('*') && !weekday.starts_with('*'),
        })
    }

    fn day_matches(&self, date: NaiveDate) -> bool {
        let has = |bits: u64, value: u32| bits & (1 << value) != 0;
        let in_month = has(self.days, date.day());
        let in_week = has(self.weekdays, date.weekday().num_days_from_sunday());

        has(self.months, date.month())
            && if self.either_day {
                in_month || in_week
            } else {
                in_month && in_week
            }
    }

    /// Whether a minute of the clock is one of the schedule.
    pub fn matches(&self, at: NaiveDateTime) -> bool {
        self.minutes & (1 << at.minute()) != 0
            && self.hours & (1 << at.hour()) != 0
            && self.day_matches(at.date())
    }

    /// The first minute of the schedule after a moment; none within some years means
    /// the expression names a day that does not come (`0 0 31 2 *`).
    pub fn next_after(&self, after: NaiveDateTime) -> Option<NaiveDateTime> {
        let start = after.with_second(0)?.with_nanosecond(0)? + Duration::minutes(1);
        let mut date = start.date();

        for _ in 0..HORIZON_DAYS {
            if self.day_matches(date) {
                // the day it starts in is looked at from its minute on, the rest whole
                let first = if date == start.date() {
                    start.hour() * 60 + start.minute()
                } else {
                    0
                };

                for minute in first..24 * 60 {
                    if self.hours & (1 << (minute / 60)) != 0
                        && self.minutes & (1 << (minute % 60)) != 0
                    {
                        return date.and_hms_opt(minute / 60, minute % 60, 0);
                    }
                }
            }

            date = date.succ_opt()?;
        }

        None
    }

    /// The minutes of the schedule after one moment and up to another, the oldest
    /// first; no more than `limit` of them.
    pub fn between(
        &self,
        after: NaiveDateTime,
        until: NaiveDateTime,
        limit: usize,
    ) -> Vec<NaiveDateTime> {
        let mut found = Vec::new();
        let mut from = after;

        while found.len() < limit {
            match self.next_after(from) {
                Some(next) if next <= until => {
                    found.push(next);
                    from = next;
                }
                _ => break,
            }
        }

        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(text, "%Y-%m-%d %H:%M").unwrap()
    }

    fn next(expression: &str, after: &str) -> String {
        Cron::parse(expression)
            .unwrap()
            .next_after(at(after))
            .map(|found| found.format("%Y-%m-%d %H:%M").to_string())
            .unwrap_or_default()
    }

    #[test]
    fn every_field_takes_values_ranges_lists_and_steps() {
        // 2026-12-22 is a Tuesday
        assert_eq!(next("* * * * *", "2026-12-22 10:00"), "2026-12-22 10:01");
        assert_eq!(next("*/15 * * * *", "2026-12-22 10:46"), "2026-12-22 11:00");
        assert_eq!(next("0 9 * * *", "2026-12-22 09:00"), "2026-12-23 09:00");
        assert_eq!(next("0,30 8-10 * * *", "2026-12-22 10:30"), "2026-12-23 08:00");
        assert_eq!(next("5/20 * * * *", "2026-12-22 10:06"), "2026-12-22 10:25");
        assert_eq!(next("0 8-18/5 * * *", "2026-12-22 08:00"), "2026-12-22 13:00");
        // seconds do not count: the minute a moment is in is already gone
        assert_eq!(next("* * * * *", "2026-12-22 10:00"), "2026-12-22 10:01");
    }

    #[test]
    fn days_of_the_week_are_read_with_sunday_as_zero_or_seven() {
        // weekdays at nine: from a Friday, the Monday after
        assert_eq!(next("0 9 * * 1-5", "2026-12-25 09:00"), "2026-12-28 09:00");
        assert_eq!(next("0 9 * * 0", "2026-12-22 09:00"), "2026-12-27 09:00");
        assert_eq!(next("0 9 * * 7", "2026-12-22 09:00"), "2026-12-27 09:00");
        assert_eq!(Cron::parse("0 9 * * 7"), Cron::parse("0 9 * * 0"));
    }

    #[test]
    fn a_day_of_the_month_and_one_of_the_week_are_either_one() {
        // the 1st, or any Monday: the Monday comes first
        assert_eq!(next("0 0 1 * 1", "2026-12-22 00:00"), "2026-12-28 00:00");
        assert_eq!(next("0 0 1 * 1", "2026-12-28 00:00"), "2027-01-01 00:00");
        // with a star in one of them, both must hold
        assert_eq!(next("0 0 1 * *", "2026-12-22 00:00"), "2027-01-01 00:00");
    }

    #[test]
    fn the_next_time_crosses_months_years_and_leap_days() {
        assert_eq!(next("30 23 31 12 *", "2026-12-31 23:30"), "2027-12-31 23:30");
        assert_eq!(next("0 0 29 2 *", "2026-12-22 00:00"), "2028-02-29 00:00");
        // a day that never comes has no next time
        assert_eq!(next("0 0 31 2 *", "2026-12-22 00:00"), "");
        assert_eq!(next("0 0 31 4 *", "2026-12-22 00:00"), "");
    }

    #[test]
    fn what_is_not_a_schedule_is_said() {
        for bad in [
            "",
            "* * * *",
            "* * * * * *",
            "60 * * * *",
            "* 24 * * *",
            "* * 0 * *",
            "* * 32 * *",
            "* * * 13 *",
            "* * * * 8",
            "*/0 * * * *",
            "5-1 * * * *",
            "a * * * *",
            "1,,2 * * * *",
            "mon * * * *",
        ] {
            assert!(Cron::parse(bad).is_err(), "{bad}");
        }

        let said = Cron::parse("61 * * * *").unwrap_err();
        assert!(said.contains("61") && said.contains("minute"), "{said}");
    }

    #[test]
    fn a_minute_is_one_of_the_schedule_or_not() {
        let cron = Cron::parse("*/10 9 * * 2").unwrap();

        assert!(cron.matches(at("2026-12-22 09:20")));
        assert!(!cron.matches(at("2026-12-22 09:21")));
        assert!(!cron.matches(at("2026-12-22 10:20")));
        assert!(!cron.matches(at("2026-12-23 09:20")));
    }

    #[test]
    fn the_times_between_two_moments_are_counted_up_to_a_limit() {
        let cron = Cron::parse("0 * * * *").unwrap();
        let found = cron.between(at("2026-12-22 08:00"), at("2026-12-22 11:00"), 10);

        // after the first moment, and up to the second one
        assert_eq!(
            found,
            [
                at("2026-12-22 09:00"),
                at("2026-12-22 10:00"),
                at("2026-12-22 11:00")
            ]
        );
        assert_eq!(
            cron.between(at("2026-12-22 08:00"), at("2026-12-25 08:00"), 2)
                .len(),
            2
        );
        assert!(cron
            .between(at("2026-12-22 08:00"), at("2026-12-22 08:59"), 10)
            .is_empty());
    }
}
