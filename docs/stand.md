# SIT-Cockpit – Stand, Verlauf und offene Punkte

Laufend gepflegt. Technische Details (Einrichtung, Ampel-Regeln, Betrieb in Azure) stehen in der [README](../README.md).

Live: https://cockpit.schwaiger-it.at · Stand: 28.12.2026

## Was das Cockpit heute kann

| Menüpunkt | Wofür |
|---|---|
| Start | Überblick und „Braucht Aufmerksamkeit“: kritische Kunden, ausgenutzte Sicherheitslücken, fehlgeschlagene Backups, fällige Angebote, überfällige Rechnungen |
| Kunden & Geräte | Ampel über Server und Firewalls aller Kunden (Atera), Ticket aus einem Problem, Meldungen je Kunde oder Gerät pausieren |
| Backups | Wochentabelle je Kunde mit ✓ / ✗, Veeam-Ereignisse mit Beschreibung zum Aufklappen |
| Security | Herstellermeldungen mit CVEs, betroffene Kunden, Tickets je Kunde anlegen |
| Security › Firewalls | Alle Kundenfirewalls (Fortinet, UniFi) mit Firmware, Patchstand, Support-Ablauf und zutreffenden Sicherheitshinweisen |
| Helpdesk | Offene weclapp-Tickets: nicht zugewiesen, meine, ohne Bewegung > 7 Tage; Filter nach Bearbeiter, Status, Suche; Link ins Ticket |
| Helpdesk › Statistik | Neu/erledigt je Woche (12 Wochen), Durchlaufzeit, offen nach Bearbeiter, Kunde, Status, Priorität und Alter |
| Helpdesk › Time | SIT-Time eingebettet (time.schwaiger-it.at), früher „Zeiten“ |
| Vertrieb | Kennzahlen: offene Angebote, Auftragseingang, Managed Services pro Monat |
| Vertrieb › Angebote | Wiedervorlage offener Angebote: nächster Schritt, Chance, Notizen, gewonnen/verloren |
| Vertrieb › Angebotsboard | Angebot am Tablet beim Kunden, Unterschrift, direkt nach weclapp |
| Finanzen | Nur Geschäftsführung/Buchhaltung: Kontostand, Forderungen, Umsatz, Wartungsverträge |

## Verlauf

| Datum | Änderung |
|---|---|
| 31.12.2026 | Firewalls: **„Kunde informieren“** bei Geräten mit Handlungsbedarf. Eine E-Mail je Kunde mit allen betroffenen Firewalls, Text und Empfänger vor dem Senden änderbar, Verlauf je Gerät. Direkter Versand über Microsoft 365, ohne Einrichtung öffnet sich das Mailprogramm |
| 30.12.2026 | Firewalls: **mehrere UniFi-Zugänge** über `UNIFI_API_KEYS`, `UNIFI_API_KEYS_2` … Fällt nur ein Schlüssel aus, bleiben dessen Geräte mit dem letzten Stand in der Liste |
| 29.12.2026 | Firewalls: empfohlen werden nur noch FortiOS-Zweige, die das **Modell unterstützt** (60E höchstens 7.4). Modelle ohne gepflegten Zweig (z. B. 30E, 50E, 60D, 100E) zeigen **„Gerät tauschen“** |
| 29.12.2026 | Firewalls: **SSL-VPN-Warnung** bei der empfohlenen Version, wenn das Gerät SSL-VPN durch das Update verliert (ab FortiOS 7.6.3 alle Modelle, kleine G-Modelle schon in 7.4). Zugänge zu FortiGate Cloud, FortiCare und UniFi sind eingetragen und liefern Daten |
| 28.12.2026 | Neue Seite **Security › Firewalls**: Kundenfirewalls von Fortinet und UniFi mit installierter und empfohlener Firmware, Patchstand, Support-Ablauf (nur Fortinet) und den Hinweisen, die auf die Version zutreffen, kritische zuerst. „Betroffen“ nur, wo es sich belegen lässt, sonst „nicht prüfbar“. Je Kunde steht dabei, ob ein Firewall-Vertrag in weclapp besteht (nur ja/nein); Kunden mit Vertrag, aber ohne Gerät werden gemeldet. Bisher nur mit Demo-Daten und den echten öffentlichen Meldungen geprüft, die Zugänge zu Fortinet und UniFi fehlen noch |
| 25.12.2026 | Wartungsverträge: **Stundenkontingente** aus weclapp (eigener Datensatz `serviceQuota`, nicht Teil des Vertrags) werden angezeigt: gekauft, verbraucht, übrig, gültig bis, je Kunde und als eigene Tabelle. Als verkauftes Paket gilt „Kontingent“ im Namen; diese Stunden zählen nicht als Vertragsaufwand, der Erlös ist nicht im Ertrag. Die monatlichen Flatrate- und Wartungs-Datensätze (über 300) sind Vertragsleistung: ihre Stunden zählen jetzt als Aufwand, obwohl weclapp sie als fakturiert führt |
| 17.12.2026 | Wartungsverträge: Einkaufspreise kamen aus weclapp gar nicht an, weil weclapp die Bezugsquellen nicht nach Artikel filtern lässt („unexpected filter property: articleId“). Alle Artikel standen deshalb unter „Artikel ohne Einkaufspreis“. Die Bezugsquellen werden jetzt über die Verweise am Artikel geholt (primäre Bezugsquelle bzw. Liste der Bezugsquellen) |
| 09.12.2026 | Neues Menü **Helpdesk**: Ticket-Übersicht (offene weclapp-Tickets, Filter, Link ins Ticket) und Statistik (12 Wochen); „Zeiten“ heißt jetzt **Time** und liegt unter Helpdesk. Zahl im Menü = nicht zugewiesene Tickets (nach dem ersten Öffnen) |
| 04.12.2026 | Rechnungs- und Auftragslinks auf die weclapp-Schreibweise umgestellt (`/app/sales-invoice/<id>`, `/app/purchase-invoice/<id>`, `/app/sales-order/<id>`) – vorher „not found“ |
| 04.12.2026 | Finanzen: Liquiditätsvorschau rechnet jetzt mit den tatsächlichen Bankbewegungen der letzten 90 Tage (Ø Eingänge und Ausgänge je Monat, inkl. Gehälter, Miete, Steuern). Grund: rund 200 Eingangsrechnungen 2026 (ca. € 197.000) sind in weclapp nicht als bezahlt abgeglichen und standen alle als fällig in der Vorschau. Fehlt der Abgleich bei mehr als der Hälfte der Rechnungen (älter als 60 Tage), zeigt das Cockpit nur die Eingangsrechnungen der letzten 30 Tage |
| 04.12.2026 | Finanzen: offene Forderungen nach Alter filtern (auch per Klick auf die Balken), Eingangsrechnungen nach Fälligkeit; Rechnungsnummern öffnen die Rechnung in weclapp. Eingangsrechnungen, die über 90 Tage überfällig sind (meist bezahlt, aber in weclapp nicht abgeglichen), zählen nicht mehr in die Liquiditätsvorschau und werden eigens ausgewiesen; Vorschau zeigt, wie viel davon schon überfällig ist |
| 04.12.2026 | Neue Angebote (letzte 3 Tage) erscheinen auch unter „Fällig“ mit Schild „neu“ – vorher nur unter „Alle“, weil die erste Wiedervorlage erst nach 7 Tagen kommt |
| 04.12.2026 | Ältere Angebotsversionen, die in weclapp auf „offen“ stehen bleiben, obwohl die neue Version angenommen ist, zählen nicht mehr als offen (Angebote und Vertrieb) |
| 04.12.2026 | Angebote, aus denen schon ein Auftrag entstanden ist (z. B. teilweise übernommen), zählen nicht mehr als offen – eigene Ansicht „Mit Auftrag“, mit einem Klick in weclapp auf „angenommen“ setzen; gilt auch für die Kennzahl unter Vertrieb |
| 04.12.2026 | Automatische Erkennung „vermutlich schon beauftragt“ wieder entfernt (brachte in der Praxis nichts). Geblieben: Häkchen im Gewonnen-Dialog „schon über anderen Auftrag/Rechnung beauftragt“ – zählt dann nicht als Abschluss des Monats |
| 04.12.2026 | Gewonnen/Verloren funktioniert jetzt auch bei alten weclapp-Angeboten (Fehler „non legacy quotations“ bzw. „overwrite quotationType with NONE“): Status wird direkt am Angebot gesetzt, kein neuer Auftrag |
| 04.12.2026 | Link „In weclapp öffnen“ auf die neue weclapp-Oberfläche umgestellt (`/app/quotation/<id>`) |
| 03.12.2026 | Angebote: mehrere Versionen eines Angebots als eine Zeile, Button „In weclapp öffnen“, Angebote und Angebotsboard als Unterpunkte von Vertrieb |
| 03.12.2026 | Neue Seite **Angebote**: Wiedervorlage aller offenen weclapp-Angebote, Notizen, Chance, gewonnen/verloren schreibt nach weclapp |
| 30.11.2026 | Backups: am Montag wird die Vorwoche gezeigt (letzte abgeschlossene Nacht) statt einer leeren Woche |
| 27.11.2026 | Neue Seite **Backups**: Wochentabelle je Kunde mit Ereignisdetails |
| 24.11.2026 | SIT-Time wird eingebettet statt kopiert – immer aktuell |
| 24.11.2026 | Meldungen je Kunde oder Gerät pausieren |
| 24.11.2026 | Neue Seite **Security**, Tickets je betroffenem Kunden |
| 22.11.2026 | Finanzen: Wartungsverträge je Kunde, Kunden ohne Vertrag, Rentabilität |
| 19.11.2026 | Startseite, Finanzen getrennt vom Vertrieb, nächtliche Datensicherung, eigene Domain |
| 18.11.2026 | Erste Version: Atera-Übersicht, Vertrieb, Angebotsboard, Kundenzuordnung, Ticket aus Problem |

## Offene Punkte

### Bei euch zu erledigen
- [ ] **E-Mail-Versand einrichten** (Anleitung in der README, „Kunden informieren“): App-Registrierung, auf ein Postfach beschränken, `MAIL_…` in Azure eintragen. Bis dahin öffnet das Cockpit die E-Mail im Mailprogramm.
- [x] **Firewalls: Zugänge anlegen** (erledigt am 29.12.2026) (Anleitung in der README, „Firewalls“): FortiCloud-API-Benutzer mit den Portalen FortiGate und Asset Management, UniFi-API-Schlüssel des Kontos, das bei den Kunden-Konsolen Super-Admin ist. Als App-Einstellungen in Azure eintragen. Region Europa ist voreingestellt, für UniFi reicht ein Schlüssel (ein Super-Admin-Konto). Nur falls FortiCloud Unterkonten nutzt: Konto-IDs ergänzen.
- [ ] **Firewalls live prüfen**: Anzahl der Geräte gegen FortiCloud und UniFi vergleichen (das Blättern bei vielen Geräten ist bei Fortinet nicht dokumentiert), zwei bis drei Firmware-Stände am Gerät kontrollieren, Geräte ohne Kunden zuordnen. „Firewall-Vertrag“ bei einigen Kunden gegen weclapp prüfen; heißen die Artikel anders, `FIREWALL_CONTRACT_PATTERN` anpassen.
- [ ] **Angebote mit echten Daten prüfen**: Liste ansehen, beim ersten „Verloren“ in weclapp kontrollieren, ob das Angebot auf „abgelehnt“ steht.
- [ ] **Offene Altangebote abarbeiten**: schon beauftragte als gewonnen markieren (Häkchen „schon über anderen Auftrag/Rechnung beauftragt“) und in weclapp kontrollieren, ob sie auf „angenommen“ stehen.
- [ ] **„Mit Auftrag“ abarbeiten**: Vertrieb › Angebote › „Mit Auftrag“ – Angebote mit Auftrag auf „angenommen“ setzen; Link zum Auftrag (`…/app/sales-order/<id>`) prüfen.
- [ ] **Helpdesk mit echten Daten prüfen**: Stimmen offene/erledigte Tickets? Ticketlink (`…/app/ticket/<id>`) anklicken.
- [ ] **Kontokorrentrahmen in weclapp am Bankkonto eintragen** (derzeit 0) – dann zeigt die Finanzseite den Rahmen neben dem Kontostand.
- [ ] Optional: **Zahlungsabgleich für Eingangsrechnungen in weclapp** – dann rechnet das Cockpit automatisch wieder mit echten offenen Posten.
- [ ] **Versionen prüfen**: Werden mehrere Versionen eines Angebots als eine Zeile gezeigt?
- [ ] **Im Echtbetrieb noch nicht angesehen**: Meldungen pausieren, Security-Tickets an echte weclapp-Kunden, SIT-Time-Einbettung mit Microsoft-Anmeldung.
- [ ] **Liste „Artikel ohne Einkaufspreis“ nach dem Deploy vom 17.12. prüfen**: Dort sollten nur noch Artikel stehen, die in weclapp wirklich keine Bezugsquelle mit gültigem Preis haben. Diese Preise dann in weclapp nachpflegen.
- [ ] **Stunden der Wartungsverträge stichprobenartig prüfen** (Finanzen → Wartungsverträge).
- [ ] Optional: In Atera für Veeam, Ereignis-ID 190 die Stufe **„Information“** mitüberwachen. Dann zeigen die Backups echte Erfolgs-Haken statt „kein Fehler gemeldet“.
- [ ] Aufräumen: Deploy-Key bzw. GitHub-Secret `SIT_TIME_DEPLOY_KEY` löschen, falls angelegt (wird nicht mehr gebraucht).

### Beim Cockpit
- [ ] Support-Enden der FortiOS-Zweige in `config/security.json` (`fortiosSupportEnd`) bei jedem neuen Zweig nachtragen; Quelle ist endoflife.date, nicht Fortinet selbst.
- [ ] Alte Timer-Daten der früheren SIT-Time-Kopie liegen noch im Cockpit-Datenordner (stören nicht, können weg).

## Ideen für danach
- **Wochenmail am Montag** je Mitarbeiter: fällige Angebote, fehlgeschlagene Backups, kritische Sicherheitslücken.
- Verlorene Angebote auswerten: Gründe und Summen pro Quartal.
