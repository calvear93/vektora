/// A visit of a patient, with the people that took part in it.
Include %occStatus

Import (Clinic.Data, Clinic.Util)

Class Clinic.Visit Extends (%Persistent, %JSON.Adaptor) [ ClassType = persistent, SqlTableName = Visit ]
{

/// Where the visits of a day are kept.
Parameter GLOBAL = "^ClinicVisit";

Parameter MAXROWS As INTEGER = 500;

Property Code As %String(MAXLEN = 20) [ Required ];

Property Started As %TimeStamp [ InitialExpression = {$ZDATETIME($HOROLOG, 3)} ];

Property Patient As Clinic.Patient;

Property Tags As list Of %String(MAXLEN = 50);

Relationship Notes As Clinic.Note [ Cardinality = many, Inverse = Visit ];

Index CodeIndex On Code [ IdKey, Unique ];

/// Closes the visit, and says how it went.
Method Close(pReason As %String = "done", Output pCount As %Integer) As %Status
{
	#dim tNote As Clinic.Note = ..Notes.GetAt(1)
	set tSC = $$$OK, pCount = 0
	try {
		s x=1 w:x>0 !,"closed ""well""",! ; a comment
		if (..Code = "") || '$isobject(..Patient) {
			set tSC = $$$ERROR($$$GeneralError, "no code")
			quit
		}
		for i=1:1:$length(pReason, ",") set ^||tmp($job, i) = $piece(pReason, ",", i)
		&sql(SELECT COUNT(*) INTO :pCount FROM Clinic.Visit WHERE Code = :code AND (Open = 1))
		throw:SQLCODE<0 ##class(%Exception.SQL).CreateFromSQLCODE(SQLCODE, %msg)
		do ..Notes.Insert(##class(Clinic.Note).%New())
		do log^ClinicLog("visit", .pCount)
		write:pCount>..#MAXROWS !, $zdatetime($horolog, 3)
		&html<<p class="visit">Closed</p>>
		quit:pCount?1.3N  write "short"
	} catch ex {
		set tSC = ex.AsStatus()
	}
	/* several
	   lines */
	quit tSC
}

ClassMethod Today() As %Integer [ Language = python ]
{
    import iris
    # how many there are
    return len([v for v in iris.sql.exec("select 1")])
}

ClientMethod show(pText) [ Language = javascript ]
{
	alert(pText + 1);
}

Query Open(pDay As %Date) As %SQLQuery(CONTAINID = 1)
{
SELECT ID, Code FROM Clinic.Visit WHERE Started > :pDay
}

XData Schema [ MimeType = application/json ]
{
{
  "name": "visit",
  "open": true
}
}

XData Messages
{
<MsgMap UrlPath="visit"><!-- none yet --></MsgMap>
}

Storage Default
{
<Data name="VisitDefaultData">
<Value name="1"><Value>Code</Value></Value>
</Data>
}

}
