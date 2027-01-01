// Shopping list logic without any DOM: aisles, recognising products, amounts and suggestions.

// Aisles in the order you walk through the shop. `words` are product names (also used to
// complete what you type); `hidden` words only help to recognise the aisle.
// `weight` decides when two words in one name match equally well ("yoghurt aardbei" = dairy).
export const AISLES = [
  { id: 'groente', label: 'Groente & fruit', weight: 1,
    words: 'aardappelen,zoete aardappel,krieltjes,tomaten,cherrytomaatjes,komkommer,sla,ijsbergsla,veldsla,rucola,paprika,uien,rode ui,bosui,sjalot,knoflook,gember,wortels,winterpeen,broccoli,bloemkool,spinazie,andijvie,boerenkool,spitskool,rode kool,witlof,spruitjes,courgette,aubergine,champignons,prei,sperziebonen,snijbonen,sugarsnaps,mais,maiskolf,radijs,bleekselderij,venkel,pompoen,bietjes,asperges,avocado,taugé,roerbakgroente,soepgroente,appels,peren,bananen,druiven,aardbeien,frambozen,blauwe bessen,bramen,kersen,citroenen,limoen,sinaasappels,mandarijnen,mango,kiwi,ananas,meloen,watermeloen,perzik,nectarine,abrikoos,pruimen,granaatappel,basilicum,peterselie,koriander,bieslook,munt',
    hidden: 'aardappel,tomaat,snoeptomaten,snoeptomaatjes,ui,wortel,appel,peer,banaan,aardbei,citroen,sinaasappel,mandarijn,pruim,groente,groenten,fruit,salade,bessen,piepers,kool,bonen,champignon,limoenen,perziken,nectarines,tauge,peen,dille,aardappels,rauwkost,paddenstoelen' },
  { id: 'brood', label: 'Brood & bakkerij', weight: 6,
    words: 'brood,volkorenbrood,witbrood,bruinbrood,stokbrood,afbakbroodjes,bolletjes,broodjes,croissants,pistolets,ciabatta,naanbrood,pitabroodjes,wraps,krentenbollen,ontbijtkoek,beschuit,crackers,knäckebröd,rijstwafels,eierkoeken,cake,taart,appeltaart,hamburgerbroodjes',
    hidden: 'broodje,bol,bollen,croissant,tortilla,koek,wrap,cracker,knackebrod,roggebrood,bagel,bagels,boterham,boterhammen,gebak,pannenkoeken,poffertjes' },
  { id: 'vlees', label: 'Vlees & vega', weight: 2,
    words: 'gehakt,rundergehakt,kipfilet,kippendijen,kip,drumsticks,biefstuk,speklapjes,spekjes,ontbijtspek,bacon,rookworst,braadworst,worstjes,knakworst,hamburgers,gehaktballen,karbonade,schnitzel,cordon bleu,slavinken,shoarma,gyros,riblappen,stoofvlees,varkenshaas,spareribs,kalkoenfilet,tofu,tempeh,vegaburgers,vegagehakt',
    hidden: 'vlees,kippen,kippenpoten,spek,worst,hamburger,burger,burgers,gehaktbal,ballen,karbonades,slavink,filet,kalkoen,sate,saté,schnitzels,vega,vegetarisch,lams,biefstukken,kipkluifjes' },
  { id: 'vis', label: 'Vis', weight: 3,
    words: 'zalm,zalmfilet,gerookte zalm,kabeljauw,garnalen,mosselen,haring,makreel,kibbeling,tilapia,pangasius,forel,vissticks',
    hidden: 'vis,visfilet,tonijn,tonijnsteak,schol,schelvis,koolvis,paling,inktvis,calamaris' },
  { id: 'zuivel', label: 'Zuivel, kaas & eieren', weight: 5,
    words: 'melk,halfvolle melk,volle melk,karnemelk,chocolademelk,havermelk,sojamelk,yoghurt,griekse yoghurt,kwark,vla,skyr,boter,roomboter,margarine,halvarine,kruidenboter,eieren,kaas,geraspte kaas,plakken kaas,smeerkaas,roomkaas,mozzarella,feta,parmezaan,geitenkaas,brie,mascarpone,slagroom,kookroom,zure room,crème fraîche',
    hidden: 'ei,eitjes,room,creme fraiche,toetje,toetjes,pudding,drinkyoghurt,optimel,bakboter,zuivel,hüttenkäse,huttenkase,ricotta,halloumi' },
  { id: 'beleg', label: 'Beleg & ontbijt', weight: 7,
    words: 'pindakaas,hagelslag,chocoladepasta,jam,honing,appelstroop,vlokken,ham,achterham,kipfilet plakjes,salami,filet americain,leverworst,rosbief,hummus,muesli,cruesli,havermout,cornflakes,brinta,granola',
    hidden: 'beleg,vleeswaren,stroop,ontbijtgranen,nutella,chorizo,pate,paté,sandwichspread,boterhamworst,fricandeau,smeerworst,muisjes,eiersalade,tonijnsalade,kipkerrie salade' },
  { id: 'voorraad', label: 'Pasta, rijst & voorraad', weight: 8,
    words: 'pasta,spaghetti,macaroni,penne,lasagnebladen,tagliatelle,rijst,basmatirijst,couscous,quinoa,noedels,mie,bami,nasi,bloem,suiker,zout,peper,olijfolie,zonnebloemolie,azijn,ketjap,mayonaise,ketchup,mosterd,curry,fritessaus,pesto,pastasaus,tomatensaus,tomatenpuree,gezeefde tomaten,passata,kokosmelk,bouillonblokjes,soep,tomatensoep,appelmoes,kidneybonen,kikkererwten,linzen,witte bonen in tomatensaus,tonijn in blik,augurken,olijven,zilveruitjes,kroepoek,taco\'s,bakmeel,pannenkoekenmix,vanillesuiker,bakpoeder,paprikapoeder,kaneel,kerrie,oregano,nasikruiden,jus',
    hidden: 'saus,kruiden,olie,blik,blikje,pot,potje,conserven,bouillon,puree,poeder,mix,wereldgerecht,sambal,gist,maizena,meel,dressing,bulgur,risotto,gnocchi,ravioli,tortellini,wokolie,croutons,paneermeel' },
  { id: 'snacks', label: 'Snoep, koek & chips', weight: 9,
    words: 'chips,paprikachips,nootjes,pinda\'s,borrelnootjes,cashewnoten,walnoten,amandelen,rozijnen,popcorn,zoutjes,chocolade,chocoladereep,snoep,drop,winegums,koekjes,stroopwafels,speculaas,mueslirepen,toastjes,kauwgom,pepermunt',
    hidden: 'noten,pinda,pindas,snoepjes,koekje,reep,repen,snack,snacks,tussendoortjes,borrelhapjes,biscuits,bonbons,pepernoten,kruidnoten,liga,nacho\'s,marshmallows,paaseitjes,lolly\'s,lollies' },
  { id: 'dranken', label: 'Dranken', weight: 10,
    words: 'cola,cola zero,sinas,cassis,7up,ice tea,spa rood,spa blauw,water,bruiswater,sinaasappelsap,appelsap,limonade,siroop,energydrink,bier,0.0 bier,wijn,rode wijn,witte wijn,rosé,prosecco,koffie,koffiebonen,koffiepads,koffiecups,thee',
    hidden: 'sap,fris,frisdrank,fanta,sprite,pepsi,drinken,tonic,ranja,smoothie,icetea,ijsthee,koffiemelk,cappuccino,espresso,diksap,pakjes drinken,drinkpakjes,rose,gin,whisky,rum,likeur,aquarius,aa drink' },
  { id: 'diepvries', label: 'Diepvries', weight: 11,
    words: 'pizza,frietjes,ijs,ijsjes,waterijsjes,kroketten,frikandellen,bitterballen,kipnuggets,diepvriesspinazie,diepvriesfruit,loempia\'s',
    hidden: 'friet,patat,pizza\'s,kroket,frikandel,nuggets,kaassouffles,kaassoufflés,snackmix,roomijs,ijsblokjes,ovenfriet,loempia,bapao' },
  { id: 'verzorging', label: 'Verzorging & baby', weight: 12,
    words: 'shampoo,conditioner,douchegel,zeep,handzeep,tandpasta,tandenborstels,mondwater,deodorant,scheermesjes,scheerschuim,bodylotion,zonnebrand,maandverband,tampons,inlegkruisjes,wattenstaafjes,watten,pleisters,paracetamol,ibuprofen,neusspray,tissues,zakdoekjes,lippenbalsem,luiers,billendoekjes,haargel,vitamines',
    hidden: 'deo,tandenborstel,creme,crème,gel,lotion,scheermes,floss,flosdraad,babyvoeding,haarlak,make-up,mascara,hoestdrank,condooms,pleister,badschuim' },
  { id: 'huishouden', label: 'Huishouden', weight: 13,
    words: 'wc-papier,toiletpapier,keukenpapier,keukenrol,afwasmiddel,vaatwastabletten,vaatwaszout,glansspoelmiddel,wasmiddel,wasverzachter,vlekkenverwijderaar,allesreiniger,schoonmaakazijn,wc-eend,bleek,sponsjes,vaatdoekjes,schuursponsjes,vuilniszakken,pedaalemmerzakjes,boterhamzakjes,diepvrieszakjes,aluminiumfolie,vershoudfolie,bakpapier,servetten,batterijen,lampen,kaarsen,aanstekers,lucifers,stofzuigerzakken',
    hidden: 'wc papier,wc eend,middel,papier,folie,zakjes,zakken,doekjes,reiniger,schoonmaakmiddel,schoonmaakspullen,spons,ontstopper,ontkalker,lamp,waspoeder,wastabletten,wascapsules,wasparfum,bloemen,tape,plakband,luchtverfrisser,koffiefilters,tandenstokers' },
  { id: 'dier', label: 'Huisdieren', weight: 14,
    words: 'kattenvoer,hondenvoer,kattenbrokjes,hondenbrokken,kattenbakvulling,hondensnoepjes,kattensnoepjes,vogelvoer',
    hidden: 'voer,brokjes,brokken,kattenbakkorrels,kattengrit,konijnenvoer,hooi,stro,poepzakjes,vetbollen,whiskas,felix' },
  { id: 'overig', label: 'Overig', weight: 0, words: '', hidden: '' }
]
export const AISLE_IDS = AISLES.map(a => a.id)

function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim() }
const split = s => s.split(',').filter(Boolean)
const KEYWORDS = AISLES.flatMap(a => split(a.words + ',' + a.hidden).map(w => ({ word: norm(w), aisle: a.id, weight: a.weight })))
const EXACT = new Map()
KEYWORDS.forEach(k => { if (!EXACT.has(k.word)) EXACT.set(k.word, k) })

// Which aisle does this product belong to? A whole word beats the end of a compound
// ("speltbrood" -> brood), which beats the start of one ("kaasplankje" -> kaas).
export function recogniseAisle(name) {
  const text = norm(name)
  if (!text) return 'overig'
  if (EXACT.has(text)) return EXACT.get(text).aisle
  if (/diepvries(?!zak)|ingevroren/.test(text)) return 'diepvries'
  const padded = ' ' + text.replace(/[^a-z0-9'-]+/g, ' ') + ' '
  const words = padded.trim().split(' ')
  let best = null
  for (const k of KEYWORDS) {
    let level = 0
    if (padded.includes(' ' + k.word + ' ')) level = 3
    else if (k.word.length >= 3 && words.some(w => w.length > k.word.length && w.endsWith(k.word))) level = 2
    else if (k.word.length >= 4 && words.some(w => w.startsWith(k.word))) level = 1
    if (!level) continue
    // "halfvolle melk" (two words) is more specific than "melk"; for parts of a word the longest wins
    const size = level === 3 ? k.word.split(' ').length : k.word.length
    const score = [level, size, k.weight]
    const diff = best ? (score[0] - best.score[0] || score[1] - best.score[1] || score[2] - best.score[2]) : 1
    if (diff > 0) best = { score, aisle: k.aisle }
  }
  return best ? best.aisle : 'overig'
}

// The amount is kept in the name ("Melk 2×"), so the table needs no extra column.
export const MAX_AMOUNT = 99
export function parseItem(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim()
  let m = s.match(/^(\d{1,2})\s?[x×]\s+(\S.*)$/i)
  if (m && +m[1] > 0) return { name: m[2], amount: +m[1] }
  m = s.match(/^(.*\S)\s+(?:(\d{1,2})\s?[x×]|[x×]\s?(\d{1,2}))$/i)
  if (m && +(m[2] || m[3]) > 0) return { name: m[1], amount: +(m[2] || m[3]) }
  return { name: s, amount: 1 }
}
export function formatItem({ name, amount }) { return amount > 1 ? name + ' ' + amount + '×' : name }
export function itemKey(text) { return norm(parseItem(text).name) }

// "melk, 2x brood, 1,5 liter cola" -> three items; a comma between two digits is a decimal comma
export function splitInput(text) {
  return String(text || '').replace(/(\d),(?=\d)/g, '$1\u0001').split(/[,;\n]+/)
    .map(s => s.replace(/\u0001/g, ',').trim()).filter(Boolean)
}

// Inline completion: the product that finishes what is being typed, or null. What the family buys most
// often comes first, then everyday products, then the rest (short names first: "Kaas" before "Karbonade").
const STAPLES = ['Melk', 'Brood', 'Kaas', 'Eieren', 'Boter', 'Tomaten', 'Bananen', 'Appels', 'Aardappelen', 'Yoghurt', 'Kipfilet', 'Gehakt', 'Pasta', 'Rijst', 'Wc-papier', 'Koffie', 'Komkommer', 'Paprika', 'Uien', 'Chips', 'Water']
const COMMON = STAPLES.concat(AISLES.flatMap(a => split(a.words)).sort((a, b) => a.length - b.length).map(w => w.charAt(0).toUpperCase() + w.slice(1)))
export function completeProduct(typed, history, exclude) {
  const q = norm(typed)
  // (accents that change the length would put the grey text in the wrong place)
  if (q.length < 2 || q.length !== typed.length) return null
  const counts = new Map()
  history.forEach(h => {
    const { name } = parseItem(h), key = norm(name)
    const c = counts.get(key) || { name, n: 0 }; c.n++; counts.set(key, c)
  })
  // A complete product ("kip") is never turned into another one ("Kipfilet")
  if (EXACT.has(q) || counts.has(q)) return null
  const own = [...counts.values()].sort((a, b) => b.n - a.n).map(c => c.name)
  return own.concat(COMMON).find(n => norm(n).startsWith(q) && norm(n).length === n.length && !exclude.includes(norm(n))) || null
}
