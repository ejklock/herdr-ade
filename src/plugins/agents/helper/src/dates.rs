//! Dates as the agents write them, against the milliseconds since 1970 that files and processes are timed in.

pub(crate) const DAY_MS: u64 = 24 * 60 * 60 * 1000;

/// The year, month and day of a day counted from 1970-01-01, by Howard Hinnant's `civil_from_days`.
pub(crate) fn date_of(days: u64) -> (u64, u64, u64) {
    let shifted = days + 719_468;
    let (era, day_of_era) = (shifted / 146_097, shifted % 146_097);
    let year_of_era = (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let month = if shifted_month < 10 { shifted_month + 3 } else { shifted_month - 9 };
    (year_of_era + era * 400 + u64::from(month <= 2), month, day_of_year - (153 * shifted_month + 2) / 5 + 1)
}

/// The day counted from 1970-01-01 of a date, by his `days_from_civil`; none for a date before it.
fn day_of(year: u64, month: u64, day: u64) -> Option<u64> {
    let year = year.checked_sub(u64::from(month <= 2))?;
    let (era, year_of_era) = (year / 400, year % 400);
    let shifted_month = if month > 2 { month - 3 } else { month + 9 };
    let day_of_year = (153 * shifted_month + 2) / 5 + day.checked_sub(1)?;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    (era * 146_097 + day_of_era).checked_sub(719_468)
}

/// The milliseconds since 1970 of a time as JavaScript writes it, `2026-12-27T16:25:01.904Z`; none for any other text.
pub(crate) fn millis_of(time: &str) -> Option<u64> {
    let shape = time.bytes().map(|byte| if byte.is_ascii_digit() { b'0' } else { byte });
    if !shape.eq(b"0000-00-00T00:00:00.000Z".iter().copied()) {
        return None;
    }
    let part = |from: usize, to: usize| time[from..to].parse::<u64>().ok();
    let (month, day, hour, minute, second) = (part(5, 7)?, part(8, 10)?, part(11, 13)?, part(14, 16)?, part(17, 19)?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 60 {
        return None;
    }
    Some(day_of(part(0, 4)?, month, day)? * DAY_MS + ((hour * 60 + minute) * 60 + second) * 1000 + part(20, 23)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAYS: [(u64, (u64, u64, u64)); 5] =
        [(0, (1970, 1, 1)), (11_016, (2000, 2, 29)), (11_017, (2000, 3, 1)), (20_818, (2026, 12, 31)), (20_819, (2027, 1, 1))];

    #[test]
    fn a_day_is_told_by_its_date_and_back_across_the_ends_of_months_and_years() {
        for (days, date) in DAYS {
            assert_eq!(date_of(days), date);
            assert_eq!(day_of(date.0, date.1, date.2), Some(days));
        }
    }

    #[test]
    fn a_time_is_read_as_javascript_writes_it_and_no_other_way() {
        assert_eq!(millis_of("1970-01-01T00:00:00.007Z"), Some(7));
        assert_eq!(millis_of("2026-12-27T16:25:01.904Z"), Some(1_798_388_701_904));
        for other in ["", "2026-12-27", "2026-12-27T16:25:01Z", "2026-13-27T16:25:01.904Z", "2026-12-00T16:25:01.904Z", "2026-12-27T16:25:01.904+", "1969-12-31T23:59:59.999Z", "é026-12-27T16:25:01.90Z"] {
            assert_eq!(millis_of(other), None, "{other}");
        }
    }
}
