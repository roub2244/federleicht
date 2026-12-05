// typingwords.js – Wortlisten für den Tipp-Trainer („Wörter gegen die Uhr“)
// Häufige Wörter des Alltags und der Schule. Deutsch klein geschrieben wie die Liste von Anfang an;
// Englisch so, wie man es schreibt (I, Monday, January, English … groß).
// Doppelte werden beim Laden entfernt.

const DE = `
der die das und in den von zu mit sich des auf für ist im dem nicht ein eine als auch es an werden aus er hat dass sie nach wird bei
einer um am sind noch wie einem über einen so zum war haben nur oder aber vor zur bis mehr durch man sein wurde sei hatte kann gegen
vom können schon wenn habe seine ihre dann unter wir soll ich eines diese dieser wieder keine seiner worden will zwischen immer was
sagte gibt alle diesem seit muss wurden beim doch jetzt waren damit bereits da ihr seinen müssen ab ihrer ihren ihm sagt heute
du mich mir dich dir uns euch ihnen wer wo warum wieso wann woher wohin welche welcher welches jeder jede jedes manche viele wenige
etwas nichts alles niemand jemand einige beide andere anderen ganze selbst allein zusammen sehr ganz fast kaum etwa genug eben
hier dort oben unten vorne hinten links rechts innen außen drinnen draußen überall nirgends irgendwo heute morgen gestern bald oft
manchmal selten nie immer sofort später früher danach vorher zuerst endlich plötzlich wirklich vielleicht natürlich leider gern
also deshalb trotzdem außerdem jedoch sondern denn weil obwohl während bevor nachdem falls sobald solange damit ohne statt wegen
eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf zwanzig dreißig hundert tausend million hälfte viertel erste zweite
dritte letzte nächste einmal zweimal
zeit tag woche monat jahr stunde minute sekunde morgen mittag abend nacht montag dienstag mittwoch donnerstag freitag samstag sonntag
januar februar märz april mai juni juli august september oktober november dezember frühling sommer herbst winter wochenende ferien
schule lehrer lehrerin schüler schülerin klasse unterricht pause aufgabe hausaufgabe prüfung klausur test note zeugnis fach mathe
deutsch englisch französisch latein spanisch biologie chemie physik geschichte erdkunde geographie politik kunst musik sport religion
ethik informatik wirtschaft buch seite heft blatt stift füller bleistift radiergummi lineal tafel kreide tablet laptop handy computer
internet datei ordner bild foto text satz wort buchstabe zahl rechnung formel aufsatz referat vortrag projekt gruppe partner
frage antwort beispiel lösung fehler ergebnis grund idee meinung thema problem ziel weg art teil seite punkt fall form ende anfang mitte
leben welt land stadt dorf straße haus wohnung zimmer küche bad garten tür fenster tisch stuhl bett schrank wand boden decke licht
mensch menschen mann frau kind kinder junge mädchen eltern mutter vater bruder schwester familie freund freundin oma opa nachbar
hand kopf auge ohr nase mund haar arm bein fuß herz körper gesicht stimme name alter geburtstag geschenk party feier
wasser essen trinken brot milch kaffee tee apfel obst gemüse fleisch käse kuchen frühstück mittagessen abendessen hunger durst
auto bus bahn zug fahrrad flugzeug schiff bahnhof haltestelle fahrkarte reise urlaub koffer weg karte ort platz markt laden geld euro
wetter sonne regen schnee wind wolke himmel luft erde feuer baum blume wald berg see meer fluss strand insel natur tier hund katze
vogel pferd fisch farbe rot blau grün gelb schwarz weiß grau braun orange rosa lila hell dunkel
arbeit beruf firma chef büro termin plan liste nachricht brief email anruf video film serie spiel lied sport fußball training verein
gesundheit arzt krankenhaus medizin krankheit angst freude glück liebe spaß ruhe stress hilfe danke bitte entschuldigung
gut neu groß klein lang kurz hoch tief alt jung schnell langsam leicht schwer früh spät viel wenig richtig falsch gleich anders
wichtig einfach möglich klar sicher genau schön hässlich warm kalt heiß nass trocken laut leise voll leer offen geschlossen teuer
billig reich arm stark schwach müde wach krank gesund froh traurig böse nett freundlich lustig ernst ruhig wild weit nah breit eng
dick dünn sauber schmutzig frei bereit fertig fleißig faul klug dumm interessant langweilig spannend schwierig bekannt fremd eigen
besser beste mehr meisten weniger wenigsten erst letzte ähnlich normal wirklich echt toll super cool okay
machen sagen gehen kommen sehen geben stehen finden bleiben liegen denken nehmen tun dürfen halten lassen zeigen führen sprechen
bringen fahren meinen fragen kennen gelten stellen spielen arbeiten brauchen folgen lernen schreiben lesen rechnen üben verstehen
erklären beschreiben vergleichen begründen erläutern beurteilen erörtern zusammenfassen nennen analysieren interpretieren
setzen legen sitzen laufen rennen springen schwimmen fliegen tragen ziehen drücken öffnen schließen beginnen anfangen aufhören enden
kaufen verkaufen bezahlen kosten suchen holen schicken bekommen erhalten wählen entscheiden versuchen helfen danken antworten rufen
hören fühlen riechen schmecken lachen weinen schlafen träumen essen trinken kochen backen waschen putzen aufräumen wohnen leben
sterben wachsen ändern bauen malen zeichnen singen tanzen reisen wandern warten hoffen glauben wissen lieben mögen hassen vergessen
erinnern merken treffen besuchen einladen feiern teilen gewinnen verlieren zählen messen planen prüfen testen üben wiederholen
benutzen speichern löschen drucken senden teilen tippen klicken
`;

const EN = `
the be to of and a in that have I it for not on with he as you do at this but his by from they we say her she or an will my one all
would there their what so up out if about who get which go me when make can like time no just him know take people into year your
good some could them see other than then now look only come its over think also back after use two how our work first well way even
new want because any these give day most us is was are were been has had did does said made went got took came saw knew thought
where why while before since until though although however therefore because unless whether either neither both each every few many
much more less least very really quite almost always never often sometimes usually already still yet again soon later today
tomorrow yesterday tonight here everywhere somewhere nowhere above below inside outside between behind around through across
under against during without within along among toward towards upon
one two three four five six seven eight nine ten eleven twelve twenty thirty hundred thousand million half once twice second third
last next
minute hour week month morning afternoon evening night Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February
March April may June July August September October November December spring summer autumn fall winter weekend holiday
school teacher student pupil class lesson break homework test exam grade subject maths math English German French Spanish Latin
biology chemistry physics history geography politics art music sport religion science computer book page notebook pen pencil
eraser ruler board tablet laptop phone internet file folder picture photo text sentence word letter number answer question example
solution mistake result reason idea opinion topic problem goal essay project group partner presentation homework report
life world country city town village street house home flat apartment room kitchen bathroom garden door window table chair bed wall
floor light person man woman child children boy girl parents mother father brother sister family friend neighbour neighbor
grandmother grandfather baby name age birthday present gift party
hand head eye ear nose mouth hair arm leg foot heart body face voice water food drink bread milk coffee tea apple fruit vegetables
meat cheese cake breakfast lunch dinner hungry thirsty car bus train bike bicycle plane ship station ticket trip travel journey
holiday suitcase map place market shop money price weather sun rain snow wind cloud sky air earth fire tree flower forest mountain
lake sea river beach island nature animal dog cat bird horse fish colour color red blue green yellow black white grey gray brown
orange pink purple light dark
job work office boss company meeting plan list message email call video film movie series game song football team club health
doctor hospital medicine illness fear joy happiness love fun peace stress help thanks please sorry
great little old big high small large long short young important early late right wrong same different easy hard difficult
possible clear sure true false real nice beautiful ugly warm cold hot wet dry loud quiet full empty open closed expensive cheap rich
poor strong weak tired awake ill sick healthy happy sad angry kind friendly funny serious calm wild far near wide narrow thick thin
clean dirty free ready busy clever smart stupid interesting boring exciting famous strange own better best worse worst similar
normal fine cool amazing awesome
make say go come see give stand find stay lie think take do let show lead speak bring drive mean ask know play work need follow
learn write read count practise practice understand explain describe compare discuss analyse analyze summarise summarize evaluate
put set sit run jump swim fly carry pull push open close begin start stop finish end buy sell pay cost search fetch send receive
choose decide try help thank answer call hear listen feel smell taste laugh cry sleep dream eat cook bake wash clean tidy live die
grow change build paint draw sing dance travel walk wait hope believe love like hate forget remember notice meet visit invite
celebrate share win lose measure check repeat type click save delete print watch keep turn move happen become seem leave hold
bring tell call feel provide include continue set learn change lead understand watch follow stop create speak read allow add spend
grow offer appear consider expect suggest raise pass report decide pull agree support explain develop carry break thank receive
`;

const list = (s) => [...new Set(s.trim().split(/\s+/))];

export const WORD_LISTS = {
  words: { name: 'Deutsch', meta: 'Häufige deutsche Wörter', words: list(DE) },
  'words-en': { name: 'Englisch', meta: 'Häufige englische Wörter', words: list(EN) },
};
