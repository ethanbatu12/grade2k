// What the announcer says. {name} = the player's announcer nickname (or first name), {full} = full name,
// {team} = their team, {n} = a number (points in the game, streak length…).
// The admin can change every official player's nickname and lines in Admin → Announcer (saved to Supabase);
// these are the starting defaults.

export const GENERIC = {
  bucket: ['{name} scores.', '{name} with the bucket.', 'Two for {name}.', '{name} gets it to go.', 'Nice finish by {name}.', '{name} puts it in.', 'Easy money for {name}.', '{name}, off the glass.'],
  three: ['{name} from downtown!', 'Bang! {name} for three!', '{name} lets it fly... got it!', 'From way out there, {name}!', 'Splash! {name} hits the three.', '{name} drains it from deep!', 'Three ball, {name}. Cash.'],
  deep: ['Oh, from the parking lot! {name}!', 'Are you kidding me? {name} from WAY downtown!', '{name} pulled up from the logo!'],
  dunk: ['{name} throws it DOWN!', 'Oh, what a slam by {name}!', '{name} with the hammer!', 'Get him a poster! {name} with the jam!', '{name} rises up and flushes it!', 'Boom! {name} finishes with authority!'],
  layup: ['{name} lays it in.', 'Smooth finish by {name}.', '{name} gets to the rim.', 'Nice touch at the rim from {name}.'],
  andOne: ['And one! {name} gets the bucket and the foul!', 'And the foul! {name} is fired up!'],
  block: ['Rejected! {name} sends it back!', 'Get that outta here! {name} with the block!', '{name} says not in my house!', 'Swatted by {name}!', 'Oh, {name} pinned it!'],
  steal: ['{name} picks his pocket!', 'Stolen by {name}!', '{name} jumps the passing lane!', 'Quick hands from {name}!', 'Turnover, and {name} takes it away.'],
  ankles: ['OH! {name} broke his ankles!', 'Somebody check on that defender! {name} with the move!', '{name} just sent him to the floor!', 'Ankles gone! {name} is cooking!', 'That is DISRESPECTFUL by {name}!'],
  assist: ['Beautiful dime from {passer}.', 'Great look by {passer}, {name} finishes.', '{passer} finds {name}. What a pass.', 'Unselfish play by {passer}.'],
  poster: ['OH MY! {name} JUST PUT {victim} ON A POSTER!', 'POSTERIZED! {name} dunks all over {victim}!', '{name} TAKES OFF... AND {victim} IS ON THE FLOOR! WHAT A SLAM!', 'Somebody frame that one! {name} on {victim}!', '{victim} wanted no part of that! {name} with the poster!'],
  screen: ['Great screen by {name}.', '{name} sets the pick, and he\'s free!', 'Brick wall screen from {name}.', '{name} with the screen, nobody\'s getting through that.'],
  miss: ['No good.', 'Off the mark.', 'Rims out.', 'Just short.', 'Won\'t go.'],
  coldStreak: ['{name} can\'t buy a bucket right now.', 'That\'s {n} straight misses for {name}. The rim is not his friend tonight.', '{name} might want to check his shoes, because those shots are going everywhere.', '{name} is ice cold. Somebody get him a heater.'],
  hotStreak: ['{name} is on fire! That\'s {n} straight!', '{name} can\'t miss right now!', 'Somebody stop {name}! He\'s heating up!', '{name} has it going tonight.'],
  scoring: ['{name} already has {n} points in this one.', 'That\'s {n} for {name}. What a performance.', '{name} is putting on a show, {n} points.'],
  run: ['{team} on a {n} to nothing run!', 'Big run for {team}, {n} straight points.', '{team} has all the momentum right now.'],
  close: ['This one is going down to the wire!', 'Tight game, every possession matters now.', 'You can feel the tension in here.', 'Neither team wants to blink.'],
  gamePoint: ['Game point {team}!', '{team} is one bucket away.', 'Next score could win it for {team}!'],
  gameWinner: ['{name} FOR THE WIN... BANG! GAME OVER!', 'OH MY! {name} WITH THE GAME WINNER!', '{name} CALLS GAME! UNBELIEVABLE!', 'ARE YOU KIDDING ME? {name} WINS IT!'],
  buzzer: ['AT THE BUZZER! {name}! I CAN\'T BELIEVE IT!', '{name} BEATS THE BUZZER! WHAT A SHOT!'],
  bigGame: ['What a game from {name}.', '{name} was the best player on the floor tonight.', 'Tip your cap to {name}, that was special.'],
  tipoff: ['Here we go! {home} against {away}.', 'Welcome in, everybody! {home} and {away}, let\'s play some basketball.', 'It\'s game time! {home} taking on {away}.'],
  final: ['That\'s the final. {winner} win it, {score}.', 'Ball game! {winner} take this one, {score}.', 'And it\'s over. {winner} with the win.'],
  championship: ['{winner} ARE YOUR CHAMPIONS!', 'CHAMPIONS! {winner} WIN THE TITLE!'],
};

/** Starting announcer lines for the official players (the admin can change all of it). */
export const PLAYER_DEFAULTS = {
  // Ethan Batushansky — 3-level scorer, 99 handles
  mx6henxp978zud: {
    nickname: 'Batu',
    intro: ['And at point guard, the man with the 99 handles, Ethan Batushansky!'],
    bucket: ['Batu gets wherever he wants on this court.', 'Too smooth. That\'s Batu.'],
    three: ['Batu from deep! He makes it look easy!', 'Splash zone, Batu!'],
    dunk: ['Batu throws it down! I didn\'t know he had that in him!'],
    ankles: ['Batu with the handles! The defender needs a new pair of ankles!', 'Batu is dancing on him! Ninety-nine handles, folks!'],
    miss: ['Batu missed? Check the scoreboard, that might be a glitch.', 'Even the game\'s creator misses sometimes. Don\'t tell anyone.'],
    bigGame: ['Batu built this game, and tonight he owned it.'],
    gameWinner: ['BATU! THE CREATOR WINS IT!'],
  },
  // Blake Butler "bb" — glass cleaner, 99 strength & dunks
  mx6hayxachrd66: {
    nickname: 'B.B.',
    intro: ['Coming off the glass and through the rim, Blake Butler, B.B.!'],
    dunk: ['B.B. with a grown man slam!', 'B.B. just tested the rim\'s warranty!', 'Do NOT get in front of B.B. at the rim!'],
    bucket: ['B.B. bullies his way in.', 'Too strong! B.B. scores.'],
    block: ['B.B. swats it into next week!'],
    miss: ['B.B. tried a jumper. Let\'s just stay in the paint next time, big fella.', 'B.B. clanks it. The rim fought back for once.'],
    bigGame: ['B.B. owned the paint tonight.'],
    gameWinner: ['B.B. SLAMS IT HOME FOR THE WIN!'],
  },
  // Benji Kaplan — sharpshooter, 99 three
  mx6h70qumnyl0e: {
    nickname: 'Benji',
    intro: ['The best shooter in the building, Benji Kaplan!'],
    three: ['Benji Bucket from three!', 'Benji doesn\'t even look at the rim anymore. Splash!', 'You leave Benji open, you pay. Every time.'],
    bucket: ['Benji with the soft mid-range touch.'],
    miss: ['Benji missed a three. Somebody call the news.', 'Benji\'s shot came up short, he\'s blaming the lighting.'],
    bigGame: ['Benji Kaplan, absolute flamethrower tonight.'],
    gameWinner: ['BENJI FROM THREE! FOR THE WIN!'],
  },
  // Joey Benzequan "jbenz" — athletic finisher, 99 speed
  mx6g6c4o5j7lwn: {
    nickname: 'J-Benz',
    intro: ['Fastest man on the court, Joey Benzequan, J-Benz!'],
    bucket: ['J-Benz blows right by him!', 'J-Benz, zero to sixty and a layup.'],
    dunk: ['J-Benz takes flight!', 'J-Benz with the high-speed jam!'],
    steal: ['J-Benz is everywhere on defense!'],
    miss: ['J-Benz was moving so fast he forgot to slow down for the shot.', 'J-Benz beat everybody down the floor, including the ball.'],
    gameWinner: ['J-BENZ WITH THE WINNER! NOBODY CAN CATCH HIM!'],
  },
  // Sammy "Suga" — 98 block, rim protector
  mx6fgty0xx91lc: {
    nickname: 'Suga',
    intro: ['The rim protector, Sammy, Suga!'],
    block: ['Suga with the sweet rejection!', 'You don\'t bring that weak stuff around Suga!', 'Suga said no sugar for you!'],
    dunk: ['Suga with a sweet slam!', 'Suga throws it down!'],
    miss: ['Suga at the line... let\'s just say it\'s not his sweet spot.', 'Suga misses. Not so sweet that time.'],
    bigGame: ['Suga controlled both ends tonight.'],
    gameWinner: ['SUGA! SWEETEST SHOT OF THE NIGHT!'],
  },
  // Noah Sulman — 3-level scorer, speed + mid-range
  mx6h2nbo74qyqj: {
    nickname: 'Sully',
    intro: ['Three-level scorer, Noah Sulman!'],
    bucket: ['Sully from the mid-range, pure.', 'Sully gets to his spot and buries it.'],
    three: ['Sully from three!'],
    miss: ['Sully forgot to pass, again. Bold strategy.', 'Sully passes about as often as a solar eclipse.'],
    gameWinner: ['SULLY FOR THE WIN!'],
  },
  // Jonah Silverman "try hard" — 99 stamina, lockdown
  mx6gyp03nzbnzh: {
    nickname: 'Try Hard',
    intro: ['Never stops running, Jonah Silverman, Try Hard!'],
    steal: ['Try Hard lives up to the name!', 'Try Hard is guarding him like it\'s game seven!'],
    bucket: ['Try Hard hustles his way to two.'],
    three: ['Try Hard knocks down the three!'],
    miss: ['Try Hard tried hard. It didn\'t go in.', 'Points for effort, Try Hard. Just not on the scoreboard.'],
    bigGame: ['Try Hard outworked everyone out there.'],
    gameWinner: ['TRY HARD WINS IT! HARD WORK PAYS OFF!'],
  },
  // Harry Present — 99 offensive rebound, glass cleaner
  mx6gg7t0al8qdk: {
    nickname: 'H-Pres',
    intro: ['The glass cleaner, Harry Present, H-Pres!'],
    bucket: ['H-Pres cleans it up!', 'Every rebound belongs to H-Pres.'],
    block: ['H-Pres protects the paint!'],
    miss: ['H-Pres misses, but don\'t worry, he\'ll probably get his own rebound.', 'H-Pres took a jumper. A bold choice.'],
    bigGame: ['H-Pres cleaned the glass all game.'],
    gameWinner: ['H-PRES PUTS IT BACK FOR THE WIN!'],
  },
  // Alon Shiffman — point forward
  mx6gtjhqvpgext: {
    nickname: 'Shiff',
    intro: ['The point forward, Alon Shiffman!'],
    bucket: ['Shiff with the mid-range jumper.', 'Shiff does a little bit of everything.'],
    three: ['Shiff knocks down the three!'],
    miss: ['Shiff\'s shot was a little shifty that time.', 'Shiff misses, he\'s got a whole playbook of excuses.'],
    gameWinner: ['SHIFF WINS IT!'],
  },
  // Ethan Doane — center, 99 rebounds and dunks, 1 three
  mx6hndojeazd0d: {
    nickname: 'Big Doane',
    intro: ['The big man in the middle, Ethan Doane!'],
    dunk: ['Big Doane with the monster jam!', 'Big Doane breaks the rim!', 'Big Doane said move!'],
    block: ['Big Doane with the swat!'],
    three: ['BIG DOANE FROM THREE?! What is happening?!'],
    miss: ['Big Doane shooting threes. Coach, call a timeout.', 'Big Doane from outside... he knows it. We know it. The rim knows it.'],
    bigGame: ['Big Doane owned the boards tonight.'],
    gameWinner: ['BIG DOANE FOR THE WIN!'],
  },
  // Lucas Davis "evo Juke" — sharpshooter, 99 passing
  mx6fn3ip33pb5z: {
    nickname: 'Evo Juke',
    intro: ['Here comes Lucas Davis, Evo Juke!'],
    ankles: ['Evo Juke! He juked him right out of the gym!', 'That\'s why they call him Evo Juke!'],
    three: ['Evo Juke from three, wet!'],
    assist: ['Evo Juke with the no-look dime!'],
    miss: ['Evo Juke juked himself out of that shot.', 'Evo Juke missed. Even the ball got juked.'],
    gameWinner: ['EVO JUKE WINS IT! WHAT A SHOT!'],
  },
  // Micha — 99 passing, 99 speed with ball
  mx6g1e0lqqgwc9: {
    nickname: 'Micha',
    intro: ['The floor general, Micha!'],
    assist: ['Micha with the dime! He sees everything!', 'Micha threads the needle!'],
    ankles: ['Micha with the handles! Too quick!'],
    bucket: ['Micha slices to the rim.'],
    miss: ['Micha missed. He was probably looking for a pass.', 'Micha should have passed that one. He passes everything else.'],
    gameWinner: ['MICHA FOR THE WIN!'],
  },
  // Charlie Goldstein — 99 stamina, glass cleaner
  mx6hj5g052mmho: {
    nickname: 'Goldy',
    intro: ['The Energizer bunny, Charlie Goldstein, Goldy!'],
    bucket: ['Goldy with the putback.', 'Golden touch from Goldy.'],
    block: ['Goldy gets up for the block!'],
    miss: ['Goldy\'s shot was not so golden.', 'Goldy misses. He\'ll run another ten miles and try again.'],
    gameWinner: ['GOLDY! GOLDEN SHOT FOR THE WIN!'],
  },
  // Noam Levy "nuni" — 99 speed, 88 steal
  mx6glqlw2skx2q: {
    nickname: 'Nuni',
    intro: ['Lightning quick, Noam Levy, Nuni!'],
    steal: ['Nuni with the pickpocket!', 'Nuni\'s hands are too quick!'],
    bucket: ['Nuni on the break, easy two.'],
    miss: ['Nuni was so fast the shot couldn\'t keep up.', 'Nuni misses. Fast feet, cold hands tonight.'],
    gameWinner: ['NUNI WINS IT!'],
  },
  // Nittai — 99 speed center, 1 free throw
  mx6h0a5yz7i76z: {
    nickname: 'Nitro',
    intro: ['The speedster center, Nittai, Nitro!'],
    bucket: ['Nitro beats everyone down the floor!'],
    dunk: ['Nitro flushes it!'],
    miss: ['Nitro at the free throw line. Everybody duck.', 'Nitro\'s jumper is still under construction.'],
    gameWinner: ['NITRO FOR THE WIN! I CAN\'T BELIEVE IT!'],
  },
  // Eli Oteo — lockdown defender (on paper)
  mx7yr19cio2hsj: {
    nickname: 'Eli',
    intro: ['The defensive specialist, Eli Oteo!'],
    block: ['Eli with the block! Defense wins championships!'],
    steal: ['Eli comes up with the steal!'],
    bucket: ['Eli scores! The crowd goes wild!'],
    miss: ['Eli\'s offense is a work in progress. Like, a very early draft.', 'Eli misses. Hey, he\'s here for the defense.'],
    gameWinner: ['ELI OTEO WINS IT! THE UNDERDOG STORY OF THE YEAR!'],
  },
};
export const LINE_KEYS = [
  ['nickname', 'Nickname the announcer uses', false],
  ['intro', 'Introduction', true], ['bucket', 'Scores a basket', true], ['three', 'Makes a three', true], ['dunk', 'Dunks', true],
  ['ankles', 'Breaks ankles', true], ['assist', 'Great pass', true], ['block', 'Blocks a shot', true], ['steal', 'Steals the ball', true],
  ['miss', 'Misses (jokes)', true], ['bigGame', 'Big game', true], ['gameWinner', 'Game winner', true],
];
