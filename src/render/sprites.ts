// Sprites are authored as text and painted once at start-up. Everything is 8x8 pixels except
// the Center Tower, which is one single 16x16 sprite covering its four cells.
// "." is transparent; each other letter is looked up in a colour map.

import { CHAMPIONS, Kind, UnitType } from '../sim/types';
import { COLONY, PAL, type ColonyColors } from './palette';

export const TILE = 8;
export type Sprite = HTMLCanvasElement;

function paint(rows: string[], colors: Record<string, string>): Sprite {
  const size = rows.length;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  for (let y = 0; y < size; y++) {
    const row = rows[y];
    for (let x = 0; x < size; x++) {
      const color = colors[row[x]];
      if (!color) continue;
      g.fillStyle = color;
      g.fillRect(x, y, 1, 1);
    }
  }
  return canvas;
}

const TREES: string[][] = [
  ['..dDD...', '.dDLDD..', 'dDLDDDd.', 'dDDDDDd.', '.dDDDd..', '..dtd...', '...t....', '........'],
  ['...D....', '..DLD...', '..dDd...', '.DLDDD..', '.dDDDd..', 'dDDDDDd.', '...t....', '........'],
  ['.DD.....', 'DLDd..D.', 'dDDd.DLD', '.t..dDDd', '.t...dd.', '......t.', '........', '........'],
];

const MOUNTAINS: string[][] = [
  ['...sS...', '..sSMm..', '..SMMm..', '.MMMMmm.', '.MMmMMm.', 'MMMMmMmm', 'MMmMMmmm', 'mmmmmmmm'],
  ['........', '....sS..', '...sMMm.', '.s.MMMm.', 'sSMMMmmm', 'SMMmMMmm', 'MMMMmMmm', 'mmmmmmmm'],
];

// Snowy pines for cold lands (s is snow on the branches).
const PINES: string[][] = [
  ['...s....', '..sDs...', '..dDD...', '.sDDDs..', '.dDDDD..', 'sDDDDDs.', 'ddDDDdd.', '...t....'],
  ['....s...', '...dDs..', '..sDDD..', '..dDDDs.', '.sDDDDD.', '.dDDDDDd', '....t...', '........'],
  ['..s.....', '.sDs..s.', '.dDd.sDs', 'sDDDsdDd', 'dDDDdDDD', '..t..dt.', '..t...t.', '........'],
];

// Palms and cacti for hot lands.
const PALMS: string[][] = [
  ['.LL..LL.', 'L.LDDL.L', '..DttD..', '.L.t..L.', '...t....', '...t....', '..t.....', '..t.....'],
  ['....C...', '.C..Cc..', '.Cc.Cc.C', '.CcCCcCc', '..CCCc..', '....Cc..', '....Cc..', '........'],
  ['..L.LL..', '.LDLDDL.', 'L..tt..L', '....t...', '....t...', '...t....', '...t....', '........'],
];

// Snow-capped rock, flat-topped mesas and the high peaks in the middle of a range.
const SNOWY_MOUNTAINS: string[][] = [
  ['...sS...', '..sssS..', '..sSSm..', '.sSMMSm.', '.MMmMMm.', 'MMMMmMmm', 'MMmMMmmm', 'mmmmmmmm'],
  ['........', '....sS..', '...ssSm.', '.s.sSMm.', 'sSSMMmmm', 'SMMmMMmm', 'MMMMmMmm', 'mmmmmmmm'],
];
const MESAS: string[][] = [
  ['........', '.tttttt.', 'RRRRRRRr', 'RRrRRRrr', 'RRRRrRrr', 'RrRRRRrr', 'RRRRRrrr', 'rrrrrrrr'],
  ['........', '..tttt..', '..RRRr..', '..RRrr..', '.tRRRrt.', 'RRRRRrrr', 'RRrRRrrr', 'rrrrrrrr'],
];
const PEAK = ['....s...', '...ssS..', '..ssSSm.', '..sMMSm.', '.MsMMmm.', 'MMMMmMmm', 'MMmMMmmm', 'mmmmmmmm'];

/** Leaf colours for the broadleaf trees of each biome that has them. */
const AUTUMN_LEAVES = [
  { d: '#a04a22', D: '#d0702c', L: '#f0a848', t: PAL.trunk },
  { d: '#a07a1c', D: '#d2a530', L: '#f2d466', t: PAL.trunk },
];
const MARSH_LEAVES = { d: '#33503a', D: '#46683f', L: '#6a8c50', t: '#5a4630' };

// Each house has one window and an off-centre door, so none of them reads as a face.
const HOUSES: string[][] = [
  ['........', '..HRRr..', '.HRRRRr.', 'HRRRRRRr', '.WWWWWw.', '.WnWWdw.', '.WWWWdw.', '........'],
  ['........', '.HRRRRr.', '.RRRRRr.', '.rrrrrr.', '.WWWWWw.', '.WWnWdw.', '.WWWWdw.', '........'],
  ['.....c..', '..HRrc..', '.HRRRRr.', 'HRRRRRRr', '.WWWWWw.', '.WdWnWw.', '.WdWWWw.', '........'],
  ['..HRr...', '.HRRRr..', '.rrrrr..', '.WWWWw..', '.WnWWwL.', '.WWWWwG.', '.WdWWwG.', '........'],
];

// One sprite for the whole 2x2 Center Tower. The flag is drawn separately so it can wave.
const TOWER = [
  '.......p........',
  '.......p........',
  '.......p........',
  '..S.SS.SS.SS.S..',
  '..SSSSSSSSSSSs..',
  '..SSSSSSSSSSSs..',
  '..RRRRRRRRRRRr..',
  '..rrrrrrrrrrrr..',
  '..SSSSSSSSSSSs..',
  '..SSnSSnSSnSSs..',
  '..SSnSSnSSnSSs..',
  '..SSSSSSSSSSSs..',
  '..SSSSSddSSSSs..',
  '..SSSSSddSSSSs..',
  '.SSSSSSddSSSSSs.',
  '.sDDDDDDDDDDDDD.',
];

const WALL = ['........', 'SS.SS.SS', 'SSSSSSSS', 'sSsRRSss', 'ssssssss', 'sDssDsss', 'DDDDDDDD', '........'];
const FARM = ['........', '.RRr.yY.', '.WWw.Yy.', '.WdW.yY.', '.yYyYyY.', '.YyYyYy.', '.yYyYyY.', '........'];
const FIELD = ['yYyYyYyY', 'YyYyYyYy', 'yYyYyYyY', 'YyYyYyYy', 'yYyYyYyY', 'YyYyYyYy', 'yYyYyYyY', 'YyYyYyYy'];
const RESEARCH = ['...gg...', '..HRRr..', '.HRRRRr.', '.SSSSSs.', '.DSDSDs.', '.DSDSDs.', '.SSddSs.', '........'];

const CROSSBOW = ['...kk...', '..kRRk..', '.k.RR.k.', '..SSSS..', '..SssS..', '..SnsS..', '..SssS..', '.SSSSSs.'];
const BARRACKS = ['........', '.HRRRRr.', 'HRRRRRRr', '.SSSSSs.', '.SHRRSs.', '.SSRRSs.', '.SSddSs.', '........'];
const KENNEL = ['........', 'k.k.k.k.', 'kkkkkkkk', '.RRr....', '.WWw.bb.', '.WpW.bb.', 'kkkkkkkk', '........'];
const RUBBLE = ['........', '..m.....', '.mMm..m.', '..m..mMm', '.....m..', '.mM.....', 'mMMm.mm.', '........'];

// Units are 6x6 and face right; the renderer mirrors them when they walk left.
const SHIELD_UNIT = ['..SS..', '..ff..', '.RRRSs', '.RRRSs', '..rr..', '.p.p..'];
const HOUND_UNIT = ['......', '....bb', 'b...bp', '.bbRb.', '.bbbb.', '.p..p.'];

// Buildings research unlocks.
const BALLISTA = ['k......k', '.k.WW.k.', '..kWWk..', '...kk...', '.SSRRSs.', '.SsRRsS.', '.SsddsS.', '.DDDDDD.'];
const FLAME = ['...o....', '..oOo.o.', '.oOOOoO.', '.SOOOOS.', '..SRRS..', '..SssS..', '..SRRS..', '.SSSSSs.'];
const BELL = ['...Rr...', '..RRRr..', '.SSSSSs.', '.S.BB.s.', '.SBBBBs.', '.S.pp.s.', '.SSSSSs.', '.DDDDDD.'];
const FROST = ['...Ii...', '..IiiI..', '..IiiI..', '...Ii...', '.SSRRSs.', '.SsIIsS.', '.SssssS.', '.DDDDDD.'];
const LIGHTNING = ['..Z..Z..', '...ZZ...', '...MM...', '..MZZM..', '...MM...', '..SRRS..', '.SSssSs.', '.DDDDDD.'];
const SHRINE = ['...E....', '..EeE...', '...E....', '.RRRRRr.', '.S.SS.s.', '.S.ee.s.', '.S.SS.s.', '.DDDDDD.'];
const CANNON = ['S.SS.S.S', 'SSSSSSSs', '.MMMMMMp', '.SSSSSs.', '.SRRRRs.', '.SsSSsS.', '.SsddsS.', 'DDDDDDDD'];
const OBELISK = ['...VV...', '...vV...', '..vvVv..', '..vVVv..', '..vvVv..', '..vVVv..', '.SSRRSs.', 'DDDDDDDD'];
const MINE = ['........', '..KKKK..', '.KKKKKK.', 'KkkkkkkK', 'Kk.pp.kK', 'Kk.pp.kK', '.kgRRgk.', '..p..p..'];
const FISHERY = ['...R....', '..RRr...', '.RRRRr..', '...k....', 'kkkkkkkk', 'k.k..k.k', 'QQQQQQQQ', 'QqQQQqQQ'];
const MARKET = ['........', 'RWRWRWRW', 'rWrWrWrW', '.k....k.', '.kOgEOk.', '.kkkkkk.', '.k....k.', '........'];
const BANK = ['...SS...', '..SggS..', '.SSSSSS.', '.DDDDDD.', '.SDSDSs.', '.SDSDSs.', '.SSSSSS.', 'DDDDDDDD'];
const LIBRARY = ['..HRRr..', '.HRRRRr.', 'HRRRRRRr', '.WWWWWw.', '.WOEiWw.', '.WOEiWw.', '.WWddWw.', '........'];
const OBSERVATORY = ['......p.', '..SSSp..', '.SSSpSs.', '.SSSSSs.', '.RRRRRr.', '.SnSSSs.', '.SSddSs.', '.DDDDDD.'];
const ACADEMY = ['...AA...', '..AAAa..', '.SSSSSS.', 'SnSnSnSs', 'SSSSSSSs', 'SnSddSnS', 'SSSddSSs', 'DDDDDDDD'];
const BASTION = ['SS.SS.SS', 'SSSSSSSS', 'SsSSSsSS', 'SSRRRRSs', 'SsRrrRss', 'SSSSSSSs', 'sDsDsDsD', 'DDDDDDDD'];
const CAMP = ['...pR...', '...p....', '...H....', '..HRr...', '.HRRRr..', 'HRRpRRr.', 'RRRpRRrr', 'kkkkkkkk'];
const ARCHERY = ['.RRRR...', 'RWWWWR..', 'RWRRWR..', 'RWRRWR.k', 'RWWWWR.k', '.RRRR..k', '..k..k.k', '.kk..kk.'];
const SPEARHALL = ['W......W', '.k....k.', '..k..k..', '.HRkkRr.', 'HRRRRRRr', '.WWWWWw.', '.WnWWdw.', '.WWWWdw.'];
const STABLE = ['...HR...', '..HRRr..', '.HRRRRr.', 'HRRRRRRr', '.kkkkkk.', '.kpWWpk.', '.kpWWpk.', '.kkkkkk.'];
const WORKSHOP = ['..MM.MM.', '..MMMMM.', '.SSSSSSs', '.SkkkkSs', '.SkMMkSs', '.SkkkkSs', '.SSddSSs', 'DDDDDDDD'];
const MONASTERY = ['...W....', '..WWW...', '...W....', '..SSS...', '.SSSSS..', 'SSSnSSS.', 'SSSdSSS.', 'DDDDDDD.'];
const POWDER = ['........', '.SSSSSs.', '.SRSSRs.', '.SSRRSs.', '.SRSSRs.', '.SSSSSs.', '.kOk.kOk', '.kkk.kkk'];
const PLAZA = ['R......R', '.SSSSSS.', '.SQqqQs.', '.SqMMqs.', '.SqMMqs.', '.SQqqQs.', '.SsssSs.', 'R......R'];
const THORNS = ['k.k.k.k.', 'kSkSkSkS', 'SSSSSSSS', 'sSsRRSss', 'ssssssss', 'sDssDsss', 'DDDDDDDD', '........'];
const BANNERHALL = ['p..p..p.', 'RR.RR.RR', 'Rr.Rr.Rr', 'HRRRRRRr', '.SSSSSs.', '.SnSSns.', '.SSddSs.', 'DDDDDDDD'];
// The later ages: gunpowder, industry, the modern day.
const MUSKET = ['k......k', '.k....k.', '..k..k..', '.HRRRRr.', 'HRRRRRRr', '.SSSSSs.', '.SnSSns.', '.SSddSs.'];
const PRESS = ['.WWWWWW.', '.WpWpWW.', '.WWWWWW.', 'HRRRRRRr', '.SMMMMs.', '.SMkkMs.', '.SSddSs.', 'DDDDDDDD'];
const FACTORY = ['.M....M.', '.M....M.', '.MS..SM.', 'SSSSSSSS', 'SnSnSnSs', 'SSSSSSSs', 'SSSddSSs', 'DDDDDDDD'];
const MGNEST = ['........', '....MMMM', '...MM...', '.yYyYyY.', 'yYMMMMYy', 'YyMppMyY', 'yYyYyYyY', '.DDDDDD.'];
const ARTWORKS = ['......MM', '....MMM.', '..MMM...', '.SMSSSs.', 'SSSSSSSs', 'SkkSSkks', 'SkkddkkS', 'DDDDDDDD'];
const TANKWORKS = ['.SSSSSS.', 'SSSSSSSS', 'SMMMMMMS', 'SM....MS', 'SMRRRRMS', 'SMppppMS', 'SSSSSSSS', 'DDDDDDDD'];
const AIRFIELD = ['DDDDDDDD', 'D..W...D', 'D.WWW..D', 'DWWRWWWD', 'D.WWW..D', 'D..W...D', 'DyDyDyDy', 'DDDDDDDD'];
const AA = ['.M..M...', '.M..M...', '.MM.MM..', '..MMM...', '.SRRRSs.', '.SSSSSs.', '.SsddsS.', 'DDDDDDDD'];
const POWER = ['..SSSS..', '..S..S..', '.S....S.', '.S.ZZ.S.', '.S.Z..S.', 'S..ZZ..S', 'SSSSSSSS', 'DDDDDDDD'];
const SILO = ['...R....', '..RWR...', '..WWW...', '..WRW...', '..WWW...', '.SWWWS..', 'SSDDDSSs', 'DDDDDDDD'];
const HEX = ['.E....E.', '..E..E..', '...VV...', '..VEEV..', '.SSVVSs.', '.SvEEvS.', '.SsvvsS.', 'DDDDDDDD'];
const MARKSMAN = ['...pp...', '..RRRr..', 'MMMRR...', '.SSSSSs.', '..SnsS..', '..SssS..', '..SnsS..', '.SSSSSs.'];
const RAILGUN = ['......Ae', '....AMM.', '..AMM...', '.MMM....', '.SRRRSs.', 'SSSSSSSs', 'SAaAaAsS', 'DDDDDDDD'];
const RADAR = ['.MMMMMM.', 'M......M', '.M.Z..M.', '..MMMM..', '....M...', '.SRRRSs.', '.SsssSs.', 'DDDDDDDD'];
const NUKE = ['...y....', '..yYy...', '..pyp...', '..yYy...', '..ypy...', '.SyYyS..', 'SSDDDSSs', 'DpDyDpDD'];
const RAMWORKS = ['........', '.HRRRRr.', 'HRRRRRRr', '.kkkkkk.', 'MMkkkkMM', '.kkkkkk.', '.p.pp.p.', 'kkkkkkkk'];
const ARCANUM = ['...V....', '..VvV...', '.VVvVV..', '..SSS...', '.SRRRS..', '.SnVnS..', '.SSdSS..', 'DDDDDDDD'];
const GUILD = ['........', '.pppppp.', 'pRRRRRRp', '.SSSSSs.', '.SnSSns.', '.SSppSs.', '.SSppSs.', 'DDDDDDDD'];
const HELIPAD = ['DDDDDDDD', 'DMMMMMMD', 'DMyMMyMD', 'DMyyyyMD', 'DMyMMyMD', 'DMyMMyMD', 'DMMMMMMD', 'DDDDDDDD'];
const GRANARY = ['...RR...', '..RRRr..', '.RRRRRr.', '.WWWWWw.', '.WyYyYw.', '.WyYyYw.', '.WWddWw.', '........'];
const EXCHANGE = ['.SSSSSS.', 'SSSSSSSS', '.S.S.S.S', '.S.S.S.S', '.SgSgSgS', '.S.S.S.S', 'SSSSSSSS', 'DDDDDDDD'];
const ALCHEMIST = ['......A.', '...c.AAa', '..HRr.a.', '.HRRRr..', '.WWWWw..', '.WAgAw..', '.WWddw..', '........'];
const UNIVERSITY = ['...AA...', '..AaaA..', '.SSSSSS.', 'SRRRRRRS', 'SnSnSnSS', 'SSSSSSSS', 'SnSddSnS', 'DDDDDDDD'];
const SPYDEN = ['........', '..pppp..', '.pppppp.', 'ppRRRRpp', '.SSSSSs.', '.SnSSns.', '.SSddSs.', 'DDDDDDDD'];
const RAM_UNIT = ['......', '.RRRR.', 'RRRRRR', 'kkkkMM', 'kkkkMM', '.p..p.'];
const MAGE_UNIT = ['..VV.e', '.VVVVk', '..ff.k', '.RRRRk', '.RRR.k', '.p.p.k'];
const ASSASSIN_UNIT = ['..pp..', '..pf..', '.pRRp.', 'W.RRp.', '..rr..', '.p.p..'];
const GUNSHIP_UNIT = ['........', '...M....', '..RRRR..', 'MRRRRRRn', '.RRRRRR.', '...M....', '..MMMM..', '........'];
const ZOMBIE_UNIT = ['..GG..', '..Gp..', '.RRRGG', 'GRrR..', '..rr..', '.p..p.'];
const BRUTE_UNIT = ['..GGGG..', '..GpGp..', '..GGGG..', 'GRRRRRRG', 'GRRrRRRG', '.RRRRRR.', '..rr.rr.', '..pp.pp.'];
const TELEPORT = ['.A.V.A..', '..AVA...', '.VAeAV..', '..AVA...', '.A.V.A..', '.SRRRSs.', '.SsVVsS.', 'DDDDDDDD'];
const LAIR = ['..KKKK..', '.KKKKKK.', 'KKKRrKKK', 'KKppppKK', 'KppppppK', 'KppppppK', 'KkpppkKK', 'KKKKKKKK'];
// The third wave: starters, modern weapons and the buildings that pay for them.
const WATCHTOWER = ['...oO...', '..OoOO..', '.pMMMMp.', '..pRRp..', '..k..k..', '..kRrk..', '.k.kk.k.', 'kkkkkkkk'];
const TRADINGPOST = ['RWRWRWR.', 'rWrWrWr.', '.k....k.', '.kgg..k.', '.kkkkkk.', '.kYykkk.', '.kyYkkk.', '........'];
const MORTAR = ['......M.', '.....MM.', '....MM..', '...MM...', '.SSMMSS.', 'SsRRRRsS', 'SsssssSs', 'DDDDDDDD'];
const TESLA = ['.Z..Z...', '..AAA.Z.', '.AaaaA..', '..AAA...', '...MM...', '..MZZM..', '.SSRRSs.', 'DDDDDDDD'];
const NAPALM = ['.....oO.', '....MMo.', '...MM...', '..MM....', '.SOOOSs.', '.SoOoSs.', '.SRRRSs.', 'DDDDDDDD'];
const BUNKER = ['........', '........', '.SSSSSS.', 'SSSSSSSS', 'SppppppS', 'SSSSSSSs', 'sSRRRRSs', 'DDDDDDDD'];
const SAM = ['.W...W..', '.WR..WR.', '..WR..WR', '..MMMMM.', '.SSMMSs.', '.SRRRSs.', '.SsssSs.', 'DDDDDDDD'];
const EMP = ['..AAAA..', '.A....A.', 'A..ZZ..A', '.A.ZZ.A.', '..AMMA..', '.SSMMSs.', '.SRRRSs.', 'DDDDDDDD'];
// The Laser's barrel is drawn live, turning to its target (see the renderer's drawBeams).
const LASER = ['........', '..MMM...', '.MMMMM..', '.MRRM...', '..MM....', '.SSRRSs.', '.SsssSs.', 'DDDDDDDD'];
const SHIELDGEN = ['..AAAA..', '.A....A.', 'A..MM..A', 'A.MeeM.A', 'A.MRRM.A', '.SSSSSs.', 'SSsssSSs', 'DDDDDDDD'];
const DRONEBAY = ['M.M..M.M', '.M....M.', 'M.M..M.M', 'DDDDDDDD', 'DSSSSSSD', 'DSRRRRSD', 'DSSddSSD', 'DDDDDDDD'];
const ROCKETS = ['.W......', '.WW.....', '.RW.....', '.R..HRr.', '.RHRRRRr', '..WWWWw.', '..WnWdw.', '..WWWdw.'];
const OIL = ['...M....', '...M....', '..MpM...', '..M.M...', '.M.p.M..', '.MpppM..', 'MRRRRRM.', 'pppppppp'];
const MALL = ['RWRWRWRW', 'rRrRrRrR', 'SSSSSSSS', 'SnnnnnnS', 'SngnngnS', 'SSSddSSS', 'SnSddSnS', 'DDDDDDDD'];
const DATACENTER = ['MMMMMMMM', 'MpZpApZM', 'MMMMMMMM', 'MpApZpAM', 'MMMMMMMM', 'MpZpApZM', 'MMMMMMMM', 'DDDDDDDD'];
const VOLLEY = ['W..W..W.', '.k.k.k..', '..kkk...', '.SRRRSs.', '.SSkSSs.', '.SSkSSs.', '.SsddsS.', 'DDDDDDDD'];
const HARBOR = ['...k....', '..RRRk..', '.RRRRRk.', '...k...k', 'kkkkkkkk', 'k.kk.k.k', 'QQkQQkQQ', 'QqQQqQQq'];
const ARCHIVE = ['.SSSSSS.', 'SSSSSSSS', 'SAkAkAkS', 'SkAkAkAS', 'SAkAkAkS', 'SSSddSSS', 'SSSddSSS', 'DDDDDDDD'];
const FLAMECORPS = ['....oO..', '...oOo..', '.HRRRRr.', 'HRRRRRRr', '.SSSSSs.', '.SOnSOs.', '.SSddSs.', 'DDDDDDDD'];
const SNIPERSCHOOL = ['M.......', '.M......', '..M.HRr.', '...HRRRr', '..HRRRRR', '.WWWWWw.', '.WnWWdw.', '.WWWWdw.'];
const ENGINEERS = ['...M....', '..MMM...', '...M.kk.', '.HRRRrk.', 'HRRRRRRr', '.SSSSSs.', '.SgSSgs.', '.SSddSs.'];
const FLAMER_UNIT = ['..MM..', '..ff..', '.RRRMo', '.RRRMO', '..rr..', '.p.p..'];
const SNIPER_UNIT = ['..rr..', '..ffMM', '.RRRk.', '.RRR..', '..rr..', '.p.p..'];
const ENGINEER_UNIT = ['..yy..', '..ff..', '.RRRkM', '.RRRk.', '..rr..', '.p.p..'];
const GOLEMFORGE = ['..KKKK..', '.KKRRKK.', 'KKKppKKK', 'KK.oO.KK', 'KK.Oo.KK', 'KKKKKKKK', 'KKKddKKK', 'DDDDDDDD'];
const ELEPHANTPEN = ['........', 'k.k..k.k', 'kkkkkkkk', '.HRRRr..', 'HRRRRRr.', '.WWWWw.K', '.WdWWwKK', 'kkkkkkkk'];
const ARMORY = ['.SSSSSS.', 'SMMMMMMS', 'SMRRRRMS', 'SMRMMRMS', 'SMRRRRMS', 'SSSddSSS', 'SSSddSSS', 'DDDDDDDD'];
const MECHBAY = ['M..MM..M', 'MMMMMMMM', 'M.MRRM.M', 'SSSSSSSS', 'SMpMpMpS', 'SSSSSSSS', 'SSSddSSS', 'DDDDDDDD'];
const DECOY = ['..R.....', '..RR....', '..R.....', 'SSRSSSs.', 'SkSkSkS.', 'SSSSSSs.', 'SkSkSkS.', 'kkkkkkkk'];
const TOTEM = ['..pVVp..', '..VeeV..', '..pVVp..', '..vRRv..', '..VVVV..', '..vRRv..', '..VVVV..', '.DDDDDD.'];
const CAUSEWAY = ['..kkkkk.', '..k...p.', '..k...S.', '.Rk...s.', 'RRRk....', 'SSSSSSqQ', 'sSsSsSQq', 'DDDDDDQQ'];
const TERRAFORMER = ['..pMMp..', '..MRRM..', '..MRRM..', '...MM...', 'K..MM..K', 'KK.ZZ.KK', 'KKKZZKKK', 'DDDDDDDD'];
const GOLEM_UNIT = ['..SSSD..', '..SSoD..', 'SSSRRsDD', 'SKsRRsKD', 'S.GssKKD', 'SK.ss.KD', '..sD.sD.', '.SSD.SDD'];
const ELEPHANT_UNIT = ['..RRR...', '.RrRRR..', 'SSSSSSS.', 'KKKDDpKK', 'KKKDDKKK', 'KKKKKKWK', '.DK.DK.K', '.DD.DD..'];
const JUGGERNAUT_UNIT = ['..MM..', '.MppM.', 'MRRRMM', 'MRRRMM', '.MMMM.', '.M..M.'];
const MECH_UNIT = ['..MMMM..', '..MpZM..', '.MMMMMMo', 'MMRRRRMO', '.MRRRRM.', '..MMMM..', '.MM..MM.', '.MM..MM.'];
const SKYDOCK = ['..RRRR..', '.RRRRRR.', '..rrrr..', 'S..MM..S', 'SSSSSSSS', 'SpWWWWpS', 'SWWddWWS', 'DDDDDDDD'];
const PHOENIXNEST = ['...oO...', '..OooO..', '.kOOOOk.', 'kkkkkkkk', 'SkkkkkkS', 'SSSSSSSS', 'SRRddRRS', 'DDDDDDDD'];
const DREADNOUGHTWORKS = ['MMMMMMMM', 'MpMMMMpM', 'MMRRRRMM', 'MRRRRRRM', 'MRppppRM', 'MRppppRM', 'MRppppRM', 'DDDDDDDD'];
const TITANVAULT = ['K.KKKK.K', 'KKSSSSKK', 'KSoSSoSK', 'KSSSSSSK', 'KRRRRRRK', 'KRppppRK', 'KRppppRK', 'DDDDDDDD'];
const DRAGONROOST = ['O.....O.', 'pp...pp.', 'SpSSSpS.', 'SSpppSS.', 'SSpOopSS', 'SSpoOpSS', 'SRRRRRRS', 'DDDDDDDD'];
const IONCANNON = ['...ZZ...', '..AeeA..', '..AeeA..', '.MMAAMM.', '..MRRM..', '.SSMMSs.', 'SsRRRRsS', 'DDDDDDDD'];
const STORMSPIRE = ['..Z..Z..', '...ZZ...', '..aAAa..', '...MM...', '..aMMa..', '...MM...', '.SsMMsS.', 'DDDDDDDD'];
const COLOSSUS = ['...gg...', '..gBBg..', '.g.BB.g.', '...BB...', '..BBBB..', '..B..B..', 'SSSSSSSS', 'DDDDDDDD'];
const EARTHSHAKER = ['.MMMMMM.', '.MppppM.', '...MM...', '...MM...', '.KKMMKK.', 'KKoOOoKK', 'KpKKKKpK', 'DDDDDDDD'];
const GREATLIBRARY = ['...gg...', '..EEEE..', '.EEEEEE.', 'SSSSSSSS', 'SpSpSpSp', 'SpSpSpSp', 'SSSSSSSS', 'DDDDDDDD'];
// On the coast: yards that launch warships, a fishing Wharf, and the boats themselves (facing right).
const DOCK = ['...R....', '..RHR...', '...k....', 'kkkkkkk.', 'k.k.k.k.', 'QQkQQkQQ', 'QqQQqQQq', 'QQQQQQQQ'];
const SHIPYARD = ['M.......', 'MMMMM...', 'M...p...', 'M.kkkkk.', 'M.kRRRk.', 'SSkkkkkS', 'SsSSsSSs', 'DDDDDDDD'];
const DRYDOCK = ['.MM..MM.', '.M....M.', 'SSSSSSSS', 'SQMMMMQS', 'SQRRRRQS', 'SQQQQQQS', 'SSSSSSSS', 'DDDDDDDD'];
const WHARF = ['..RRR...', '.RRRRR..', '.WWnWW..', '.WWdWW.I', 'kkkkkkkk', 'k.k.k.k.', 'QQkQQkQQ', 'QqQQqQQq'];
const LONGSHIP_UNIT = ['....k...', '..RRRR..', '..RHHR..', '..RRRR.p', 'k...k..k', 'kSkSkSkk', '.kkkkkk.', '........'];
const FRIGATE_UNIT = ['.R...R..', '.k...k..', 'WWW.WWW.', 'WWW.WWW.', '.k...k..', 'kkkkkkkk', 'kpkpkpkk', '.kkkkkk.'];
const BATTLESHIP_UNIT = ['........', '...ss...', '..sMMs..', 'ppMMMMpp', 'MMMMMMMM', 'RRRRRRRR', 'DMMMMMMD', '.DDDDDD.'];
const FISHINGBOAT_UNIT = ['........', '........', '...k....', '...kW...', '...kWW..', 'RRRRRRR.', '.rrrrr..', '........'];
const DRAGON_UNIT = ['..p.....', '.pRp..pp', '.pRRp.Rp', '..pRRRRO', '.RRRRRro', 'Rr.RrRR.', 'r..p..p.', '........'];
const SKYFORTRESS_UNIT = ['.RRRRRR.', 'RHHRRRRr', 'RRRRRRRr', '.rrrrrr.', '..M..M..', '.MMMMMM.', '.MnMnMM.', '..MMMM..'];
// The Phoenix seen from above, flying right: swept-back wings of flame, a forked fiery tail,
// a body in its colony's colour, a dark eye and a golden beak.
const PHOENIX_UNIT = ['.oO......', '..oOO....', '...oOOo..', 'O...oOOO.', 'oOORRROpy', 'O...oOOO.', '...oOOo..', '..oOO....', '.oO......'];
const DREADNOUGHT_UNIT = ['.MM..MMM', 'MMMM.MM.', 'RRRRMMMM', 'RRRRRRRR', 'RHRRRRHR', 'pMpMpMpM', 'MpMpMpMp', '.pppppp.'];
const TITAN_UNIT = ['.D....D.', '.pDppDp.', '.pOppOp.', 'DppooppD', 'pRpOOpRp', 'pDpOppDp', '.pp..pp.', 'Dpp..ppD'];
const DRONE_UNIT = ['........', '........', 'MM....MM', '.MRRRRM.', '..RpRR..', '.M.RR.M.', 'MM....MM', '........'];
const ROCKETEER_UNIT = ['..rr..', 'MMMfMo', '.RRR..', '.RRR..', '..rr..', '.p.p..'];

// Champions (12x12): twice the size of a soldier, each with its own unmistakable outline.
// Warlord: horned helm and a great axe. Stormcaller: a tall hat and a crackling staff.
// Ranger: a green hood and a longbow. Behemoth: a tusked, horned beast in plate.
// Necromancer: a dark hood with glowing eyes and a skull staff. Wyrm Knight: a rider on a wyvern.
const WARLORD_UNIT = ['S........MM.', 'SS.ggg..MMMM', '.SMMMMS.MMMM', '..MffM...kM.', '..MfpM...k..', '.RRMMRR..k..', 'RRRgRRRRfk..', 'rRRRRRRR.k..', 'rRRMMRR..k..', '.RRRRRR.....', '.MM..MM.....', '.pp..pp.....'];
const STORMCALLER_UNIT = ['.....V....Z.', '....VV...ZeZ', '...VVVV...Z.', '..VVgVVV..k.', '...fff....k.', '...fpf....k.', '..RAAAR..fk.', '.RAAAAARR.k.', '.RAAgAAR..k.', '.RAAAAAR..k.', 'RRAAAAARR.k.', '.rrr.rrr..k.'];
const RANGER_UNIT = ['...GGG...k..', '..GGGGG...k.', '..GGffG...pk', '..GfpfG...pk', '..RGGGR...pk', '.kRRRRRRffpk', '.kRRgRR...pk', '.kRRRRR...pk', '..GGGGG...k.', '..GG.GG..k..', '..kk.kk.....', '..pp.pp.....'];
const BEHEMOTH_UNIT = ['.S........S.', '.SS.bbbb.SS.', '..SbbbbbbS..', '.bbbpbbpbbb.', 'bbbbbbbbbbbb', 'bbIbbbbbbIbb', 'bRRRRRRRRRRb', 'bRRMMRRMMRRb', 'bRRRRgRRRRRb', 'bbbbbbbbbbbb', 'bbbb....bbbb', 'pppp....pppp'];
const NECROMANCER_UNIT = ['...vvv....S.', '..vvvvv..SpS', '..vVVVv..SSS', '..vLVLVv..k.', '..vVVVVv..k.', '.vvRRRRvv.k.', 'vvRRgRRRvfk.', 'vRRRRRRRv.k.', 'vvRRRRRRv.k.', 'vvvRRRRvv.k.', 'vvvvvvvvv.k.', '.v.v.v.v..k.'];
const WYRMKNIGHT_UNIT = ['GG...MM.....', '.GG.MffM...M', '..GGMRRM..M.', '..GGGRRMMM..', '...GRRRGGpG.', '..GGGGGGGGGO', '.GLLLLLLGG.o', 'GGLLLLLLG...', 'G.GGGGGGG...', '..GG...GG...', '..Gp...Gp...', '............'];
const SKELETON_UNIT = ['.SSSS.', '.pSpS.', '..SS..', 'SSSSSM', '..SS.M', '.S..S.'];// Beasts of the wild, and the Wild Lodge that trains them.
const LODGE = ['.k....k.', 'kk.RR.kk', '..RRRR..', '.RRRRRR.', '.kkbbkk.', '.kbddbk.', '.kbddbk.', 'kkkkkkkk'];
const BOAR_UNIT = ['...RR...', '...fR...', '..RRRR..', '.bbRRbb.', 'bbbbbbbb', 'bbbbbbpb', '.bbbbbbI', '.p.p.p.p'];
const YETI_UNIT = ['..SSSS..', '.SiSSiS.', '.SSppSS.', 'SSSSSSSS', 'SISSSSIS', 'S.SSSS.S', '..SS.SS.', '..ii.ii.'];
const CAMEL_UNIT = ['...RR...', '..kfR...', '.k.RR.yy', '..yRRy.y', '.yyyyyyy', '.yyyyyy.', '.y.y.y..', '.y.y.y..'];
const LURKER_UNIT = ['........', '..GGGG..', '.GyGGyG.', 'GGGGGGGG', 'GLGppGLG', 'GGGGGGGG', '.G.GG.G.', 'G..G..G.'];
const BEAR_UNIT = ['.bb..bb.', '.bbbbbb.', 'bbpbbpbb', 'bbbbkbbb', 'bbbbbbbb', 'bRRRRRRb', 'bbbbbbbb', '.bb..bb.'];// A barbarian stockade (16x16): sharpened stakes round a straw hut and a campfire, skulls over the gate.
const STOCKADE = [
  '................',
  '................',
  '................',
  't.t.t.t.t.t.t.t.',
  'tktktktktktktktk',
  'kKkKkKkKkKkKkKkK',
  'kKghhhhhggggggKk',
  'kKhHHHHHhgggggKk',
  'kKgdndddgggOogKk',
  'kKgdndddggOooOKk',
  'kKggggggggKOKgKk',
  'kKggggggggggggKk',
  'tktktkpsspktktkt',
  'kKkKkKpnnpKkKkKk',
  'kKkKkKpnnpKkKkKk',
  '.KKKKKKKKKKKKKK.',
];
// What is left once it falls: charred stakes and ash.
const CAMP_RUIN = [
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '..K.....K....K..',
  '.KkK...K.K..KkK.',
  '..a.aa.....a.a..',
  '.aaKaAa..aaaAa..',
  '..aaaaaKa.aa....',
  '...a.aaaa.Ka....',
  'K.K..........K.K',
  'kKk.K.......KkKk',
  '................',
  '................',
];

const WARRIOR_UNIT = ['..ff..', '..ff.W', '.RRRW.', '.RRR..', '..rr..', '.p.p..'];
const ARCHER_UNIT = ['..rr..', '..ffk.', '.RRk.k', '.RRRk.', '..rrk.', '.p.p..'];
const SPEAR_UNIT = ['.....W', '..ff.k', '..ff.k', '.RRRRk', '..rr.k', '.p.p.k'];
/** A spearman who has thrown his spear: an empty hand where the shaft was. */
const SPEARLESS_UNIT = ['......', '..ff..', '..ff..', '.RRRf.', '..rr..', '.p.p..'];
/** Sprite key for a spearman without his spear (unit sprites are otherwise keyed by UnitType). */
export const SPEARLESS = 1000;
const KNIGHT_UNIT = ['..SS..', '..RRW.', '..RR..', 'bbbbbp', 'bbbbb.', '.b..b.'];
const CATAPULT_UNIT = ['....kk', '...kM.', '..k...', 'kkkkkk', 'kRRRRk', '.p..p.'];
const MONK_UNIT = ['..ee..', '..ff..', '.rRRr.', '.RRRR.', '.RRRR.', '..pp..'];
const SAPPER_UNIT = ['..rr..', '..ff..', '.RRR.o', '.RRRMM', '..rrMM', '.p.p..'];
const GIANT_UNIT = ['..ffff..', '..fpfp..', '..ffff..', '.RRRRRR.', 'fRRRRRRf', 'f.RRRR.f', '..rr.rr.', '..pp.pp.'];
const MUSKETEER_UNIT = ['..rr..', '..ff.M', '.RRRM.', '.RRM..', '..rr..', '.p.p..'];
const ARTILLERY_UNIT = ['.....M', '...MM.', '.kMM..', 'kkkkk.', 'kRkRk.', '.p..p.'];
const TANK_UNIT = ['........', '........', '...RRMMM', '..RRRR..', '.MMMMMM.', 'MpMpMpMM', '.MMMMMM.', '........'];
const BOMBER_UNIT = ['........', '..RR....', '...RR...', 'RRRRRRRW', '...RR...', '..RR....', '........', '........'];
const BEARER_UNIT = ['pRRR..', 'pRRr..', 'p.ff..', 'pRRR..', 'p.rr..', 'p.p.p.'];
const COIN = ['........', '..gggg..', '.gGGGGg.', '.gGggGg.', '.gGggGg.', '.gGGGGg.', '..gggg..', '........'];
const FLASK = ['...bb...', '...bb...', '...bb...', '..bBBb..', '.bBLBBb.', '.bBBBBb.', '.bbbbbb.', '........'];

export interface ColonySprites {
  houses: Sprite[];
  /** 16x16: the whole Center Tower in one piece. */
  tower: Sprite;
  /** Converted buildings, indexed by Kind. */
  buildings: Record<number, Sprite>;
  /** A farm with farms around it: plain crops, no barn. */
  field: Sprite;
  /** Units indexed by UnitType; each as [facing right, facing left]. */
  units: Record<number, [Sprite, Sprite]>;
  /** The second walking frame of each unit. */
  unitsWalk: Record<number, [Sprite, Sprite]>;
  /** A white silhouette of each unit, flashed when it is hit. */
  unitsFlash: Record<number, [Sprite, Sprite]>;
  /** Champions: a red silhouette, drawn round them as an outline. */
  /** A champion's red outline, standing and walking: a deep crimson edge, a bright rim on top, and a glint. */
  unitsOutline: Record<number, [ChampionRing, ChampionRing]>;
}

export interface SpriteSet {
  trees: Sprite[];
  mountains: Sprite[];
  /** Trees and rock by biome (temperate, snow, desert, marsh, autumn). */
  biomeTrees: Sprite[][];
  biomeMountains: Sprite[][];
  /** Snow-capped peak, for rock in the heart of a range. */
  peak: Sprite;
  rubble: Sprite;
  colonies: ColonySprites[];
  icons: { gold: Sprite; science: Sprite };
  /** Landmarks: Ancient Ruins and Treasure. */
  ruins: Sprite;
  treasure: Sprite;
  /** Apocalypse: the dead, in their own rotten colours. */
  horde: ColonySprites;
  /** Barbarian guards, in rust and hide. */
  barbarians: ColonySprites;
  /** A barbarian camp's stockade (16x16), and its charred remains. */
  camp: Sprite;
  campRuin: Sprite;
}

/** The barbarians' colours. */
export const BARBARIAN = { name: 'Barbarians', main: '#b4532a', dark: '#6a2c14', light: '#e8a070' };

function colonySprites(c: ColonyColors): ColonySprites {
  const colors = {
    R: c.main,
    r: c.dark,
    H: c.light,
    W: PAL.wall,
    w: PAL.wallShade,
    d: PAL.door,
    n: PAL.window,
    c: PAL.chimney,
    G: PAL.leafMid,
    L: PAL.leafLight,
    S: PAL.stoneLight,
    s: PAL.stoneMid,
    D: PAL.stoneDark,
    p: PAL.ink,
    y: PAL.wheat,
    Y: PAL.wheatDark,
    g: PAL.gold,
    k: PAL.trunk,
    b: PAL.fur,
    f: PAL.skin,
    K: PAL.rockMid,
    Q: PAL.water,
    q: PAL.waterLight,
    O: PAL.fire,
    o: PAL.fireLight,
    I: PAL.ice,
    i: PAL.iceDark,
    Z: PAL.spark,
    M: PAL.metal,
    B: PAL.bronze,
    V: PAL.void,
    v: PAL.voidDark,
    E: PAL.holy,
    e: PAL.holyLight,
    A: PAL.science,
    a: PAL.scienceDark,
  };
  const both = (rows: string[]): [Sprite, Sprite] => {
    const right = paint(rows, colors);
    return [right, mirror(right)];
  };
  const unitRows: Record<number, string[]> = {
    [UnitType.Shield]: SHIELD_UNIT,
    [UnitType.Hound]: HOUND_UNIT,
    [UnitType.Warrior]: WARRIOR_UNIT,
    [UnitType.Archer]: ARCHER_UNIT,
    [UnitType.Spearman]: SPEAR_UNIT,
    [SPEARLESS]: SPEARLESS_UNIT,
    [UnitType.Knight]: KNIGHT_UNIT,
    [UnitType.Catapult]: CATAPULT_UNIT,
    [UnitType.Monk]: MONK_UNIT,
    [UnitType.Sapper]: SAPPER_UNIT,
    [UnitType.Giant]: GIANT_UNIT,
    [UnitType.Bearer]: BEARER_UNIT,
    [UnitType.Musketeer]: MUSKETEER_UNIT,
    [UnitType.Artillery]: ARTILLERY_UNIT,
    [UnitType.Tank]: TANK_UNIT,
    [UnitType.Bomber]: BOMBER_UNIT,
    [UnitType.Ram]: RAM_UNIT,
    [UnitType.Mage]: MAGE_UNIT,
    [UnitType.Assassin]: ASSASSIN_UNIT,
    [UnitType.Gunship]: GUNSHIP_UNIT,
    [UnitType.Zombie]: ZOMBIE_UNIT,
    [UnitType.Brute]: BRUTE_UNIT,
    [UnitType.Drone]: DRONE_UNIT,
    [UnitType.Rocketeer]: ROCKETEER_UNIT,
    [UnitType.Flamer]: FLAMER_UNIT,
    [UnitType.Sniper]: SNIPER_UNIT,
    [UnitType.Engineer]: ENGINEER_UNIT,
    [UnitType.Golem]: GOLEM_UNIT,
    [UnitType.Elephant]: ELEPHANT_UNIT,
    [UnitType.Juggernaut]: JUGGERNAUT_UNIT,
    [UnitType.Mech]: MECH_UNIT,
    [UnitType.Titan]: TITAN_UNIT,
    [UnitType.SkyFortress]: SKYFORTRESS_UNIT,
    [UnitType.Phoenix]: PHOENIX_UNIT,
    [UnitType.Dreadnought]: DREADNOUGHT_UNIT,
    [UnitType.Dragon]: DRAGON_UNIT,
    [UnitType.Warlord]: WARLORD_UNIT,
    [UnitType.Stormcaller]: STORMCALLER_UNIT,
    [UnitType.Ranger]: RANGER_UNIT,
    [UnitType.Behemoth]: BEHEMOTH_UNIT,
    [UnitType.Necromancer]: NECROMANCER_UNIT,
    [UnitType.Wyrmknight]: WYRMKNIGHT_UNIT,
    [UnitType.Longship]: LONGSHIP_UNIT,
    [UnitType.Frigate]: FRIGATE_UNIT,
    [UnitType.Battleship]: BATTLESHIP_UNIT,
    [UnitType.FishingBoat]: FISHINGBOAT_UNIT,
    [UnitType.Skeleton]: SKELETON_UNIT,
    [UnitType.BoarRider]: BOAR_UNIT,
    [UnitType.Yeti]: YETI_UNIT,
    [UnitType.CamelArcher]: CAMEL_UNIT,
    [UnitType.BogLurker]: LURKER_UNIT,
    [UnitType.Bear]: BEAR_UNIT,
  };
  const unitsWalk: Record<number, [Sprite, Sprite]> = {};
  const unitsFlash: Record<number, [Sprite, Sprite]> = {};
  const champions: Record<number, [Sprite, Sprite]> = {};
  const unitsOutline: Record<number, [ChampionRing, ChampionRing]> = {};
  for (const [type, rows] of Object.entries(unitRows)) {
    unitsWalk[Number(type)] = both(walkFrame(rows));
    const [right, left] = both(rows);
    unitsFlash[Number(type)] = [silhouette(right, '#ffffff'), silhouette(left, '#ffffff')];
    // Champions and boats are only ever drawn from here (they have no entry of their own below).
    if (Number(type) >= UnitType.Warlord) champions[Number(type)] = [right, left];
    if (CHAMPIONS.includes(Number(type))) {
      // A clean one-pixel outline round the outside: the team's colour on top, red below.
      const ring = (r: Sprite, l: Sprite): ChampionRing => ({
        plain: [outline(r, c.light, CHAMPION_RED), outline(l, c.light, CHAMPION_RED)],
        shine: [outline(r, '#ffffff', '#ffb09a'), outline(l, '#ffffff', '#ffb09a')],
      });
      const [walkR, walkL] = unitsWalk[Number(type)];
      unitsOutline[Number(type)] = [ring(right, left), ring(walkR, walkL)];
    }
  }
  return {
    houses: HOUSES.map((rows) => paint(rows, colors)),
    tower: paint(TOWER, colors),
    field: paint(FIELD, colors),
    buildings: {
      [Kind.Wall]: paint(WALL, colors),
      [Kind.Farm]: paint(FARM, colors),
      [Kind.Research]: paint(RESEARCH, colors),
      [Kind.Crossbow]: paint(CROSSBOW, colors),
      [Kind.Barracks]: paint(BARRACKS, colors),
      [Kind.Kennel]: paint(KENNEL, colors),
      [Kind.Ballista]: paint(BALLISTA, colors),
      [Kind.Flame]: paint(FLAME, colors),
      [Kind.Bell]: paint(BELL, colors),
      [Kind.Frost]: paint(FROST, colors),
      [Kind.Lightning]: paint(LIGHTNING, colors),
      [Kind.Shrine]: paint(SHRINE, colors),
      [Kind.Cannon]: paint(CANNON, colors),
      [Kind.Obelisk]: paint(OBELISK, colors),
      [Kind.Mine]: paint(MINE, colors),
      [Kind.Fishery]: paint(FISHERY, colors),
      [Kind.Market]: paint(MARKET, colors),
      [Kind.Bank]: paint(BANK, colors),
      [Kind.Library]: paint(LIBRARY, colors),
      [Kind.Observatory]: paint(OBSERVATORY, colors),
      [Kind.Academy]: paint(ACADEMY, colors),
      [Kind.Bastion]: paint(BASTION, colors),
      [Kind.Camp]: paint(CAMP, colors),
      [Kind.Archery]: paint(ARCHERY, colors),
      [Kind.SpearHall]: paint(SPEARHALL, colors),
      [Kind.Stable]: paint(STABLE, colors),
      [Kind.Workshop]: paint(WORKSHOP, colors),
      [Kind.Monastery]: paint(MONASTERY, colors),
      [Kind.PowderHouse]: paint(POWDER, colors),
      [Kind.GiantLair]: paint(LAIR, colors),
      [Kind.Plaza]: paint(PLAZA, colors),
      [Kind.Thorns]: paint(THORNS, colors),
      [Kind.BannerHall]: paint(BANNERHALL, colors),
      [Kind.MusketRange]: paint(MUSKET, colors),
      [Kind.PrintingPress]: paint(PRESS, colors),
      [Kind.Factory]: paint(FACTORY, colors),
      [Kind.MachineGun]: paint(MGNEST, colors),
      [Kind.ArtilleryWorks]: paint(ARTWORKS, colors),
      [Kind.TankFactory]: paint(TANKWORKS, colors),
      [Kind.Airfield]: paint(AIRFIELD, colors),
      [Kind.AABattery]: paint(AA, colors),
      [Kind.PowerPlant]: paint(POWER, colors),
      [Kind.MissileSilo]: paint(SILO, colors),
      [Kind.Hex]: paint(HEX, colors),
      [Kind.Marksman]: paint(MARKSMAN, colors),
      [Kind.Railgun]: paint(RAILGUN, colors),
      [Kind.Radar]: paint(RADAR, colors),
      [Kind.NukeSilo]: paint(NUKE, colors),
      [Kind.RamWorks]: paint(RAMWORKS, colors),
      [Kind.Arcanum]: paint(ARCANUM, colors),
      [Kind.Guild]: paint(GUILD, colors),
      [Kind.Helipad]: paint(HELIPAD, colors),
      [Kind.Granary]: paint(GRANARY, colors),
      [Kind.Exchange]: paint(EXCHANGE, colors),
      [Kind.Alchemist]: paint(ALCHEMIST, colors),
      [Kind.University]: paint(UNIVERSITY, colors),
      [Kind.SpyDen]: paint(SPYDEN, colors),
      [Kind.Teleport]: paint(TELEPORT, colors),
      [Kind.Watchtower]: paint(WATCHTOWER, colors),
      [Kind.TradingPost]: paint(TRADINGPOST, colors),
      [Kind.Mortar]: paint(MORTAR, colors),
      [Kind.Tesla]: paint(TESLA, colors),
      [Kind.Napalm]: paint(NAPALM, colors),
      [Kind.Bunker]: paint(BUNKER, colors),
      [Kind.SAM]: paint(SAM, colors),
      [Kind.EMP]: paint(EMP, colors),
      [Kind.Laser]: paint(LASER, colors),
      [Kind.ShieldGen]: paint(SHIELDGEN, colors),
      [Kind.DroneBay]: paint(DRONEBAY, colors),
      [Kind.RocketRange]: paint(ROCKETS, colors),
      [Kind.OilDerrick]: paint(OIL, colors),
      [Kind.Mall]: paint(MALL, colors),
      [Kind.DataCenter]: paint(DATACENTER, colors),
      [Kind.Volley]: paint(VOLLEY, colors),
      [Kind.Harbor]: paint(HARBOR, colors),
      [Kind.Archive]: paint(ARCHIVE, colors),
      [Kind.FlameCorps]: paint(FLAMECORPS, colors),
      [Kind.SniperSchool]: paint(SNIPERSCHOOL, colors),
      [Kind.EngineerCorps]: paint(ENGINEERS, colors),
      [Kind.GolemForge]: paint(GOLEMFORGE, colors),
      [Kind.ElephantPen]: paint(ELEPHANTPEN, colors),
      [Kind.Armory]: paint(ARMORY, colors),
      [Kind.MechBay]: paint(MECHBAY, colors),
      [Kind.Decoy]: paint(DECOY, colors),
      [Kind.DreadTotem]: paint(TOTEM, colors),
      [Kind.Causeway]: paint(CAUSEWAY, colors),
      [Kind.Terraformer]: paint(TERRAFORMER, colors),
      [Kind.TitanVault]: paint(TITANVAULT, colors),
      [Kind.SkyDock]: paint(SKYDOCK, colors),
      [Kind.PhoenixNest]: paint(PHOENIXNEST, colors),
      [Kind.DreadnoughtWorks]: paint(DREADNOUGHTWORKS, colors),
      [Kind.DragonRoost]: paint(DRAGONROOST, colors),
      [Kind.IonCannon]: paint(IONCANNON, colors),
      [Kind.GreatLibrary]: paint(GREATLIBRARY, colors),
      [Kind.StormSpire]: paint(STORMSPIRE, colors),
      [Kind.Colossus]: paint(COLOSSUS, colors),
      [Kind.Earthshaker]: paint(EARTHSHAKER, colors),
      [Kind.Dock]: paint(DOCK, colors),
      [Kind.Lodge]: paint(LODGE, colors),
      [Kind.Shipyard]: paint(SHIPYARD, colors),
      [Kind.DryDock]: paint(DRYDOCK, colors),
      [Kind.Wharf]: paint(WHARF, colors),
    },
    units: {
      [UnitType.Shield]: both(SHIELD_UNIT),
      [UnitType.Hound]: both(HOUND_UNIT),
      [UnitType.Warrior]: both(WARRIOR_UNIT),
      [UnitType.Archer]: both(ARCHER_UNIT),
      [UnitType.Spearman]: both(SPEAR_UNIT),
      [SPEARLESS]: both(SPEARLESS_UNIT),
      [UnitType.Knight]: both(KNIGHT_UNIT),
      [UnitType.Catapult]: both(CATAPULT_UNIT),
      [UnitType.Monk]: both(MONK_UNIT),
      [UnitType.Sapper]: both(SAPPER_UNIT),
      [UnitType.Giant]: both(GIANT_UNIT),
      [UnitType.Bearer]: both(BEARER_UNIT),
      [UnitType.Musketeer]: both(MUSKETEER_UNIT),
      [UnitType.Artillery]: both(ARTILLERY_UNIT),
      [UnitType.Tank]: both(TANK_UNIT),
      [UnitType.Bomber]: both(BOMBER_UNIT),
      [UnitType.Ram]: both(RAM_UNIT),
      [UnitType.Mage]: both(MAGE_UNIT),
      [UnitType.Assassin]: both(ASSASSIN_UNIT),
      [UnitType.Gunship]: both(GUNSHIP_UNIT),
      [UnitType.Zombie]: both(ZOMBIE_UNIT),
      [UnitType.Brute]: both(BRUTE_UNIT),
      [UnitType.Drone]: both(DRONE_UNIT),
      [UnitType.Rocketeer]: both(ROCKETEER_UNIT),
      [UnitType.Flamer]: both(FLAMER_UNIT),
      [UnitType.Sniper]: both(SNIPER_UNIT),
      [UnitType.Engineer]: both(ENGINEER_UNIT),
      [UnitType.Golem]: both(GOLEM_UNIT),
      [UnitType.Elephant]: both(ELEPHANT_UNIT),
      [UnitType.Juggernaut]: both(JUGGERNAUT_UNIT),
      [UnitType.Mech]: both(MECH_UNIT),
      [UnitType.Titan]: both(TITAN_UNIT),
      [UnitType.SkyFortress]: both(SKYFORTRESS_UNIT),
      [UnitType.Phoenix]: both(PHOENIX_UNIT),
      [UnitType.Dreadnought]: both(DREADNOUGHT_UNIT),
      [UnitType.Dragon]: both(DRAGON_UNIT),
      ...champions,
    },
    unitsWalk,
    unitsFlash,
    unitsOutline,
  };
}

/** The second step of a walk: the feet swap places. */
/**
 * A champion's outline, facing right then left: one pixel bigger than the sprite on every side,
 * so it is drawn one art pixel up and left of it. shine is the brief glint.
 */
export interface ChampionRing {
  plain: [Sprite, Sprite];
  shine: [Sprite, Sprite];
}

/** The red half of a champion's outline. */
export const CHAMPION_RED = '#e0242c';

/**
 * A one-pixel outline hugging the outside of a sprite (never in the gaps inside it, between an
 * arm and a body, say): colour 	op on the upper half, ottom on the lower.
 */
export function outline(sprite: Sprite, top: string, bottom: string): Sprite {
  const w = sprite.width;
  const h = sprite.height;
  const W = w + 2;
  const H = h + 2;
  const alpha = sprite.getContext('2d')!.getImageData(0, 0, w, h).data;
  const solid = (x: number, y: number) => x >= 1 && y >= 1 && x <= w && y <= h && alpha[((y - 1) * w + (x - 1)) * 4 + 3] > 0;
  // Everything clear that can be reached from the edge without crossing the sprite is outside.
  const outside = new Uint8Array(W * H);
  const queue: number[] = [];
  for (let x = 0; x < W; x++) queue.push(x, (H - 1) * W + x);
  for (let y = 1; y < H - 1; y++) queue.push(y * W, y * W + W - 1);
  for (const c of queue) outside[c] = 1;
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i];
    const x = c % W;
    const y = (c / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H || outside[ny * W + nx] || solid(nx, ny)) continue;
      outside[ny * W + nx] = 1;
      queue.push(ny * W + nx);
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  const split = Math.round(H / 2);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!outside[y * W + x]) continue;
      if (!(solid(x + 1, y) || solid(x - 1, y) || solid(x, y + 1) || solid(x, y - 1))) continue;
      g.fillStyle = y < split ? top : bottom;
      g.fillRect(x, y, 1, 1);
    }
  }
  return canvas;
}

function walkFrame(rows: string[]): string[] {
  const last = rows[rows.length - 1];
  let feet = last.split('').reverse().join('');
  if (feet === last) feet = '.' + last.slice(0, -1);
  return [...rows.slice(0, -1), feet];
}

/** The sprite's shape in one flat colour: hit flashes and drop shadows. */
export function silhouette(sprite: Sprite, color: string): Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = sprite.width;
  canvas.height = sprite.height;
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  g.drawImage(sprite, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = color;
  g.fillRect(0, 0, canvas.width, canvas.height);
  return canvas;
}

function mirror(sprite: Sprite): Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = sprite.width;
  canvas.height = sprite.height;
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  g.scale(-1, 1);
  g.drawImage(sprite, -sprite.width, 0);
  return canvas;
}

export function buildSprites(): SpriteSet {
  const leaves = { d: PAL.leafDark, D: PAL.leafMid, L: PAL.leafLight, t: PAL.trunk };
  const rock = { s: PAL.snow, S: PAL.snowShade, M: PAL.rockLight, m: PAL.rockDark };
  const trees = TREES.map((rows) => paint(rows, leaves));
  const mountains = MOUNTAINS.map((rows) => paint(rows, rock));
  const pine = { s: PAL.snow, D: '#2f6a52', d: '#1e4a3c', t: PAL.trunk };
  const palm = { L: '#5aa848', D: '#3c7c3a', t: '#9a6a38', C: '#5ea852', c: '#3a7a40' };
  const mesa = { t: '#ecb07a', R: '#c4703e', r: '#8e4a2a' };
  return {
    trees,
    mountains,
    biomeTrees: [
      trees,
      PINES.map((rows) => paint(rows, pine)),
      PALMS.map((rows) => paint(rows, palm)),
      TREES.map((rows) => paint(rows, MARSH_LEAVES)),
      AUTUMN_LEAVES.flatMap((colors) => TREES.map((rows) => paint(rows, colors))),
    ],
    biomeMountains: [mountains, SNOWY_MOUNTAINS.map((rows) => paint(rows, rock)), MESAS.map((rows) => paint(rows, mesa)), mountains, mountains],
    peak: paint(PEAK, rock),
    rubble: paint(RUBBLE, { M: PAL.rockMid, m: PAL.rockDark }),
    colonies: COLONY.map(colonySprites),
    horde: colonySprites({ name: 'Horde', main: '#5e4b70', dark: '#3a2f48', light: '#a597b8' }),
    barbarians: colonySprites(BARBARIAN),
    camp: paint(STOCKADE, {
      t: '#c08a50',
      k: '#8a5a2c',
      K: '#5a3818',
      g: '#9a7a50',
      h: '#e0bc68',
      H: '#a8803a',
      d: '#6a4424',
      n: '#2a1a10',
      O: PAL.fire,
      o: PAL.fireLight,
      s: '#ece4cc',
      p: PAL.ink,
    }),
    campRuin: paint(CAMP_RUIN, { K: '#2e2420', k: '#4a3a30', a: '#5e5852', A: '#8e8880' }),
    icons: {
      gold: paint(COIN, { g: PAL.goldDark, G: PAL.gold }),
      science: paint(FLASK, { b: PAL.scienceDark, B: PAL.science, L: PAL.scienceLight }),
    },
    ruins: paint(['S.....S.', 'S..S..S.', 'S..S.vS.', 'S.vSvvS.', 'SvvSvvS.', 'SSSSSSSS', 'ssssssss', '........'], { S: PAL.stoneLight, s: PAL.stoneMid, v: PAL.void }),
    treasure: paint(['........', '..bbbb..', '.bbbbbb.', 'kGkkkkGk', 'kGkgGkGk', 'kGkkkkGk', 'kkkkkkkk', 'G.g..G.g'], { k: PAL.trunk, b: PAL.fur, g: PAL.goldDark, G: PAL.gold }),
  };
}
