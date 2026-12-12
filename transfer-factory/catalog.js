// MCI Transfer Factory: subject lists for each collection.
// Each subject is looked up as a Wikipedia article. Its main image (the poster,
// logo, car, band or person) comes first, then more photos from that subject's
// Wikimedia Commons category. For films, add a year to pick a version, e.g. "Dune 2021".
// Lines starting with "TEXT:" are set as MCI typography, never searched for.
window.MCI_CATALOG = {
  "Film posters": { items: [
    "Metropolis", "Things to Come", "Just Imagine", "The Invisible Ray", "Flash Gordon (serial)", "The Day the Earth Stood Still", "Destination Moon", "When Worlds Collide",
    "The War of the Worlds 1953", "Invaders from Mars", "The Beast from 20,000 Fathoms", "This Island Earth", "Them!", "Godzilla 1954", "20,000 Leagues Under the Sea", "Creature from the Black Lagoon",
    "Tarantula", "Forbidden Planet", "Invasion of the Body Snatchers", "Earth vs. the Flying Saucers", "The Incredible Shrinking Man", "The Deadly Mantis", "Beginning of the End", "Attack of the 50 Foot Woman",
    "The Blob", "The Fly 1958", "The Time Machine 1960", "Village of the Damned", "The Creation of the Humanoids", "The Last Man on Earth", "Robinson Crusoe on Mars", "Fahrenheit 451",
    "Fantastic Voyage", "One Million Years B.C.", "Planet of the Apes", "Barbarella", "2001: A Space Odyssey", "The Andromeda Strain", "Silent Running", "Solaris",
    "Westworld", "Phase IV", "The Stepford Wives", "Logan's Run", "Close Encounters of the Third Kind", "Star Wars", "Capricorn One", "Superman",
    "Alien", "Mad Max", "Star Trek: The Motion Picture", "The Black Hole", "Outland", "The Road Warrior", "Blade Runner", "The Thing",
    "E.T. the Extra-Terrestrial", "Tron", "WarGames", "Videodrome", "The Terminator", "Dune 1984", "Nineteen Eighty-Four", "Brazil",
    "Back to the Future", "Enemy Mine", "Aliens", "The Fly 1986", "Short Circuit", "Predator", "RoboCop", "The Running Man",
    "Akira", "They Live", "The Abyss", "Back to the Future Part II", "Total Recall", "Tremors", "Terminator 2: Judgment Day", "The Rocketeer",
    "Freejack", "Universal Soldier", "Demolition Man", "Jurassic Park", "Fire in the Sky", "12 Monkeys", "Judge Dredd", "Ghost in the Shell",
    "Independence Day", "Gattaca", "The Fifth Element", "Men in Black", "Contact", "Dark City", "The Matrix", "eXistenZ",
    "Galaxy Quest", "Pitch Black", "A.I. Artificial Intelligence", "Donnie Darko", "Minority Report", "Solaris 2002", "28 Days Later", "Equilibrium",
    "The Core", "The Matrix Reloaded", "The Matrix Revolutions", "I, Robot", "Sky Captain and the World of Tomorrow", "Serenity", "V for Vendetta", "Children of Men",
    "The Fountain", "Sunshine", "Cloverfield", "WALL-E", "Moon", "District 9", "Avatar", "Inception",
    "Source Code", "Rise of the Planet of the Apes", "Prometheus", "Looper", "Dredd", "Oblivion", "Her", "Snowpiercer",
    "Under the Skin", "Edge of Tomorrow", "Ex Machina", "Mad Max: Fury Road", "The Martian", "Arrival", "Rogue One", "Blade Runner 2049",
    "Star Wars: The Last Jedi", "Annihilation", "Upgrade", "Ready Player One", "Alita: Battle Angel", "Ad Astra", "Tenet", "The Midnight Sky",
    "Dune 2021", "Everything Everywhere All at Once", "Nope", "Prey 2022", "The Creator 2023", "Poor Things", "Get Carter", "The Italian Job 1969",
    "Bullitt", "Quadrophenia", "A Clockwork Orange", "Ferris Bueller's Day Off", "Goldfinger", "The Great Escape", "The Blues Brothers", "Trainspotting",
    "Pulp Fiction", "Jaws", "The Warriors", "Nosferatu", "The Cabinet of Dr. Caligari", "King Kong 1933", "Frankenstein 1931", "Dracula 1931",
    "The Mummy 1932", "Casablanca", "Night of the Living Dead", "Plan 9 from Outer Space", "His Girl Friday", "The General 1926", "Safety Last!", "The Godfather",
    "The Godfather Part II", "Taxi Driver", "Raging Bull", "Goodfellas", "Scarface 1983", "Apocalypse Now", "The Shining", "Halloween 1978",
    "The Exorcist", "Psycho 1960", "Vertigo", "North by Northwest", "Rear Window", "The Birds", "Dr. No", "From Russia with Love",
    "Thunderball", "You Only Live Twice", "Live and Let Die", "The Spy Who Loved Me", "Zulu 1964", "The Wild Bunch", "The Good, the Bad and the Ugly", "A Fistful of Dollars",
    "Once Upon a Time in the West", "Dirty Harry", "Easy Rider", "The Graduate", "Butch Cassidy and the Sundance Kid", "Cool Hand Luke", "The Long Good Friday", "Withnail and I",
    "Lock, Stock and Two Smoking Barrels", "Snatch 2000", "Layer Cake", "Sexy Beast", "Kes 1969", "The Wicker Man 1973", "An American Werewolf in London", "Monty Python's Life of Brian",
    "Monty Python and the Holy Grail", "Raiders of the Lost Ark", "Ghostbusters 1984", "Gremlins", "The Goonies", "Top Gun", "Die Hard", "Lethal Weapon",
    "Beverly Hills Cop", "Heat 1995", "Reservoir Dogs", "Jackie Brown", "Kill Bill: Volume 1", "Fight Club", "Seven 1995", "The Big Lebowski",
    "Fargo 1996", "No Country for Old Men", "Point Break", "Speed 1994", "Face/Off", "Gladiator 2000", "Braveheart", "Forrest Gump",
    "The Shawshank Redemption", "Rocky", "First Blood", "Escape from New York", "Big Trouble in Little China", "The Evil Dead", "A Nightmare on Elm Street", "Carrie 1976",
    "Rosemary's Baby", "The Omen", "Saturday Night Fever", "Grease 1978", "Dirty Dancing", "The Breakfast Club", "Battleship Potemkin", "Sunrise: A Song of Two Humans",
    "The Kid 1921", "Modern Times", "City Lights", "The Gold Rush", "Steamboat Bill, Jr.", "The Phantom of the Opera 1925", "Wings 1927", "The Jazz Singer",
    "All Quiet on the Western Front 1930", "Little Caesar", "The Public Enemy", "Scarface 1932", "Duck Soup", "It Happened One Night", "Bride of Frankenstein", "The 39 Steps 1935",
    "Gone with the Wind", "The Wizard of Oz", "Stagecoach 1939", "Citizen Kane", "The Maltese Falcon 1941", "Double Indemnity", "The Third Man", "Sunset Boulevard",
    "Some Like It Hot", "Rebel Without a Cause", "Breakfast at Tiffany's", "Lawrence of Arabia", "Doctor Zhivago", "Bonnie and Clyde", "Point Blank 1967", "The Thomas Crown Affair 1968",
    "Le Mans 1971", "Vanishing Point", "Two-Lane Blacktop", "Smokey and the Bandit", "Convoy 1978", "The Cannonball Run", "Gone in 60 Seconds 1974", "The French Connection",
    "Shaft 1971", "Super Fly", "Enter the Dragon"
  ]},
  "Bands": { items: [
    "The Jam", "Oasis", "The Stone Roses", "The Clash", "The Who", "Joy Division", "The Specials", "Blondie",
    "The Smiths", "Happy Mondays", "The Beatles", "The Rolling Stones", "Sex Pistols", "Led Zeppelin", "Pink Floyd", "Queen",
    "The Kinks", "Small Faces", "The Doors", "Ramones", "Madness", "The Undertones", "Buzzcocks", "The Stranglers",
    "Siouxsie and the Banshees", "Depeche Mode", "New Order", "The Cure", "Duran Duran", "Blur", "Pulp", "The Verve",
    "Primal Scream", "Arctic Monkeys", "Kasabian", "Iron Maiden", "Black Sabbath", "Motörhead", "AC/DC", "Nirvana",
    "The Prodigy", "UB40", "The Police", "Dexys Midnight Runners", "The Beach Boys", "Kraftwerk", "Talking Heads", "Def Leppard",
    "Status Quo", "Thin Lizzy"
  ]},
  "Brands": { items: [
    "Atari", "Marshall Amplification", "Technics", "Vespa", "Lambretta", "Fred Perry", "Ben Sherman", "Dr. Martens",
    "Levi Strauss", "Zippo", "Polaroid", "Kodak", "Raleigh Bicycle Company", "Triumph Motorcycles", "BSA motorcycles", "Norton Motorcycle",
    "Royal Enfield", "Castrol", "Shell", "Gulf Oil", "Esso", "Texaco", "Dunlop", "Michelin",
    "Lucas Industries", "Coca-Cola", "Pepsi", "Guinness", "Heinz", "Bovril", "Brylcreem", "Pan Am",
    "BOAC", "British Rail", "London Underground roundel", "Ordnance Survey", "Meccano", "Hornby", "Commodore International", "Sinclair Research",
    "Harley-Davidson", "Ford Motor Company", "Volkswagen", "Jaguar Cars", "Mini", "Ferrari", "Porsche", "Lotus Cars",
    "Shelby American", "Rolex"
  ]},
  "Iconic cars": { items: [
    "Aston Martin DB5", "Jaguar E-Type", "Mini Cooper S 1965", "Ford Capri Mk1", "Ford Escort RS2000 Mk2", "Porsche 911 1973", "Ford Mustang 1968", "Volkswagen Beetle",
    "Volkswagen Type 2 bus", "Ferrari F40", "Lamborghini Miura", "Lancia Stratos", "Audi Quattro", "BMW E30 M3", "Mercedes-Benz 300 SL Gullwing", "DeLorean DMC-12",
    "Lotus Esprit", "Citroën DS", "Peugeot 205 GTI", "Renault 5 Turbo", "Ford Cortina Mk1", "Ford Sierra RS Cosworth", "Ford GT40", "Jaguar XJS",
    "Triumph TR6", "MG MGB", "Austin-Healey 3000", "Land Rover Series I", "Range Rover Classic", "Rolls-Royce Silver Shadow", "Lotus Seven", "AC Cobra",
    "Shelby Mustang GT500", "Chevrolet Corvette C2", "Chevrolet Camaro 1969", "Dodge Charger 1969", "Pontiac Firebird Trans Am", "Cadillac Eldorado 1959", "Ford Thunderbird 1957", "Ferrari 250 GTO",
    "Ferrari Testarossa", "Lamborghini Countach", "Porsche 356", "Fiat 500 1957", "Alfa Romeo Spider", "Datsun 240Z", "Toyota 2000GT", "Nissan Skyline GT-R R34",
    "Mazda MX-5 NA", "Ford Model T", "Morris Minor", "Reliant Robin", "Ford Transit Mk1", "Triumph Spitfire", "Jaguar Mark 2"
  ]},
  "People": { items: [
    "Michael Caine", "Sean Connery", "Steve McQueen", "Clint Eastwood", "Jack Nicholson", "Robert De Niro", "Al Pacino", "Marlon Brando",
    "James Dean", "Paul Newman", "Peter Sellers", "John Cleese", "Roger Moore", "David Jason", "Michael Palin", "Bruce Lee",
    "Christopher Lee", "Oliver Reed", "Richard Burton", "Charlie Chaplin", "Twiggy", "Audrey Hepburn", "Marilyn Monroe", "Brigitte Bardot",
    "Sophia Loren", "Elizabeth Taylor", "Jane Birkin", "Grace Jones", "Debbie Harry", "Kate Moss", "Diana Rigg", "Julie Christie",
    "Joan Collins", "Siouxsie Sioux", "Amy Winehouse", "Tina Turner", "Nina Simone", "Patti Smith", "Bettie Page", "Frida Kahlo",
    "George Best", "Bobby Moore", "Bobby Charlton", "Denis Law", "Johan Cruyff", "Pelé", "Diego Maradona", "Eric Cantona",
    "Paul Gascoigne", "Bryan Robson", "Kevin Keegan", "Bill Shankly", "Brian Clough", "Gordon Banks", "Stanley Matthews", "Jack Charlton",
    "Muhammad Ali", "Ayrton Senna", "James Hunt", "Barry Sheene", "Paul Weller", "Liam Gallagher", "Noel Gallagher", "Ian Brown",
    "David Bowie", "Freddie Mercury", "John Lennon", "Paul McCartney", "Mick Jagger", "Keith Richards", "Jimi Hendrix", "Jim Morrison",
    "Bob Marley", "Johnny Cash", "Elvis Presley", "Joe Strummer", "John Lydon", "Ian Curtis", "Roger Daltrey", "Pete Townshend",
    "Winston Churchill", "Albert Einstein", "Isambard Kingdom Brunel", "Amelia Earhart", "Neil Armstrong", "Yuri Gagarin", "Nikola Tesla", "Ada Lovelace",
    "Martin Luther King Jr.", "Malcolm X"
  ]},
  "Newspapers": { items: [
    "Daily Mirror front page Titanic 1912", "New York Times front page Titanic 1912", "The Times 1805 Trafalgar newspaper", "Daily Mirror first issue 1903", "Manchester Guardian first issue 1821", "New York Herald Lincoln assassination 1865 front page", "Daily Mail armistice 1918 front page", "Evening Standard VE Day newspaper",
    "Chicago Daily Tribune Dewey Defeats Truman", "Illustrated London News front page", "Le Petit Journal Supplément illustré", "National Police Gazette cover", "The Daily Graphic front page 1873", "New York World front page 1898", "The Sun New York 1833 newspaper", "Daily Express 1939 war newspaper",
    "Daily Herald newspaper 1912", "Picture Post magazine cover", "Punch magazine cover", "The Illustrated Police News", "TEXT:The Bum", "TEXT:The Looking Glass", "TEXT:The Lies of the World", "TEXT:The Sunday Spork",
    "TEXT:Today", "TEXT:The Crimes", "TEXT:The Telewag"
  ]},
  "Sayings": { items: [
    "TEXT:You can take the man out of the cave but you can't take the cave out of the man", "TEXT:Scroll on", "TEXT:This is not a drill", "TEXT:Man caves just got lit", "TEXT:Hand poured in Hersham", "TEXT:Measure twice cut once", "TEXT:Tea first then everything", "TEXT:If it ain't broke take it apart anyway",
    "TEXT:Workshop rules apply", "TEXT:Built not bought", "TEXT:Keep calm and carry on", "TEXT:Make do and mend", "TEXT:Dig for victory", "TEXT:Careless talk costs lives", "TEXT:Mind the gap", "TEXT:No pain no grain",
    "TEXT:Shed happens", "TEXT:Home of the brave and the bored", "TEXT:Do not touch the good tools", "TEXT:Back in five minutes"
  ]}
};
