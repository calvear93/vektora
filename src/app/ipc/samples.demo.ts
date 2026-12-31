/*
 * Some code in several languages, for the preview: what the colours of a theme are
 * looked at with, and what the checks of the editor open.
 */

const SERVICE = `import { Injectable } from './inject.ts';

const LIMIT = 500;
const ROOM = /^[a-z]+-\\d{2}$/u;

/** Books the rooms of a clinic. */
@Injectable()
export class Bookings {
	private readonly taken = new Map<string, number>();

	book(room: string, day: number): boolean {
		if (!ROOM.test(room) || this.taken.size >= LIMIT) return false;

		this.taken.set(room, day);

		return true;
	}

	next(room: string) {
		const day = this.taken.get(room) ?? null;

		return day === null ? undefined : { day: day + 1, room };
	}
}

export function describe(bookings: Bookings) {
	return [bookings.next('a-01'), bookings.book('b-02', 3)].filter(
		(one) => one !== undefined,
	);
}
`;

const PANEL = `import { useState } from 'react';

interface PanelProps {
	title: string;
	rooms: readonly string[];
}

export const Panel = ({ rooms, title }: PanelProps) => {
	const [open, setOpen] = useState(false);

	return (
		<section aria-label={title} className='panel'>
			<button disabled={rooms.length === 0} onClick={() => setOpen(!open)}>
				{open ? 'Hide' : \`Show \${rooms.length}\`}
			</button>
			{open && (
				<ul>
					{rooms.map((room) => (
						<li key={room}>{room}</li>
					))}
				</ul>
			)}
		</section>
	);
};
`;

const PYTHON = `from dataclasses import dataclass

LIMIT = 500


@dataclass(frozen=True)
class Patient:
    name: str
    age: int = 0

    @property
    def is_adult(self) -> bool:
        return self.age >= 18


def triage(patients, urgent=None):
    """The patients to see first."""
    waiting = [one for one in patients if one.is_adult or urgent is not None]
    # the oldest go first
    waiting.sort(key=lambda one: -one.age)
    return {"first": waiting[:3], "more": len(waiting) > 3, "all": True}
`;

const RUST = `use std::collections::HashMap;

const LIMIT: usize = 500;

/// A patient that waits to be seen.
#[derive(Debug, Clone)]
pub struct Patient {
    pub name: String,
    pub age: u8,
}

impl Patient {
    pub fn is_adult(&self) -> bool {
        self.age >= 18
    }
}

pub fn triage(patients: &[Patient], urgent: Option<&str>) -> HashMap<String, bool> {
    let mut seen = HashMap::new();
    // the oldest go first
    for one in patients.iter().filter(|one| one.is_adult() || urgent.is_some()) {
        seen.insert(one.name.clone(), seen.len() < LIMIT && true);
    }
    println!("{} of {}", seen.len(), patients.len());
    seen
}
`;

const JAVA = `package clinic;

import java.util.List;

/** The rooms that are booked. */
public class Booking {
	private static final int LIMIT = 500;
	private final List<String> rooms;

	public Booking(List<String> rooms) {
		this.rooms = rooms;
	}

	@Override
	public String toString() {
		return "Booking of " + rooms.size();
	}

	@Deprecated(since = "2")
	public boolean isFull(int day) {
		// a day with no rooms is never full
		return rooms != null && rooms.size() * day >= LIMIT ? true : false;
	}
}
`;

const CSHARP = `using System.Collections.Generic;

namespace Clinic
{
	/// <summary>The rooms that are booked.</summary>
	public class Booking
	{
		private const int Limit = 500;
		private readonly List<string> rooms = new();

		[Obsolete("Use IsFull")]
		public bool Full => rooms.Count >= Limit;

		public bool IsFull(int day)
		{
			// a day with no rooms is never full
			var taken = rooms.Count * day;
			return rooms != null && taken >= Limit ? true : false;
		}

		public override string ToString() => $"Booking of {rooms.Count}";
	}
}
`;

const SQL = `-- the rooms each patient booked this year
CREATE TABLE booking (
	id INTEGER PRIMARY KEY,
	room VARCHAR(20) NOT NULL,
	day DATE DEFAULT CURRENT_DATE,
	paid BOOLEAN DEFAULT FALSE
);

SELECT p.name, COUNT(*) AS bookings, MAX(b.day) AS last_day
FROM patient p
JOIN booking b ON b.patient = p.id
WHERE b.day >= '2026-01-01' AND b.paid IS NOT NULL
GROUP BY p.name
HAVING COUNT(*) > 3
ORDER BY bookings DESC
LIMIT 10;
`;

const JSON_TEXT = `{
	"name": "clinic",
	"open": true,
	"rooms": ["a-01", "b-02"],
	"limit": 500,
	"closedOn": null,
	"hours": { "from": 8.5, "to": 18 }
}
`;

const YAML = `# how the clinic is run
name: clinic
open: true
limit: 500
closedOn: ~
rooms:
  - a-01
  - b-02
hours: &hours
  from: 8.5
  to: "18:00"
weekend:
  <<: *hours
  open: false
`;

const ROUTINE = `Triage ; who is seen first
#include %occErrors
#define LIMIT 500
	quit
	;
first(ward, count) public {
	#dim patient As Clinic.Patient = ##class(Clinic.Patient).%OpenId(ward)
	set count = 0, key = ""
	for  set key = $order(^Triage(ward, key)) quit:key=""  do
	. set count = count + 1
	if (count > $$$LIMIT) || 'patient.IsAdult() {
		do log^ClinicLog("full", .count)
		&sql(SELECT COUNT(*) INTO :count FROM Clinic.Visit WHERE Ward = :ward)
	}
	write:count?1.3N !, "seen ", $piece($horolog, ",", 2), " ", ..#MAXROWS
	quit $$last(ward) + patient.Age
}
last(ward)
	quit $get(^Triage(ward), 0)
`;

/** Each sample, by its path from the root of the preview. */
export const CODE_SAMPLES: ReadonlyArray<
	readonly [path: string, text: string]
> = [
	['src/samples/', ''],
	['src/samples/Booking.cs', CSHARP],
	['src/samples/Booking.java', JAVA],
	['src/samples/clinic.json', JSON_TEXT],
	['src/samples/clinic.yaml', YAML],
	['src/samples/Panel.tsx', PANEL],
	['src/samples/rooms.sql', SQL],
	['src/samples/service.ts', SERVICE],
	['src/samples/Triage.mac', ROUTINE],
	['src/samples/triage.py', PYTHON],
	['src/samples/triage.rs', RUST],
];
