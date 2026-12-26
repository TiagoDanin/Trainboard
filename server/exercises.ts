import { ATHLETE } from './athlete.ts';
import { slug } from './util.ts';

export type Muscle =
  | 'chest' | 'upper-back' | 'lower-back' | 'trapezius' | 'front-deltoids' | 'back-deltoids' | 'biceps' | 'triceps'
  | 'forearm' | 'abs' | 'obliques' | 'quadriceps' | 'hamstring' | 'gluteal' | 'calves' | 'adductor' | 'abductors';

export const MUSCLES: Record<Muscle, string> = {
  chest: 'Chest', 'upper-back': 'Back', 'lower-back': 'Lower back', trapezius: 'Traps',
  'front-deltoids': 'Shoulders', 'back-deltoids': 'Rear delts', biceps: 'Biceps', triceps: 'Triceps',
  forearm: 'Forearms', abs: 'Abs', obliques: 'Obliques', quadriceps: 'Quads', hamstring: 'Hamstrings',
  gluteal: 'Glutes', calves: 'Calves', adductor: 'Adductors', abductors: 'Abductors',
};

type Exercise = { name: string; main: Muscle[]; assist?: Muscle[]; aliases: string[] };

// The Hevy account is in Portuguese and names the same exercise in several ways, so the aliases keep one progression per lift.
const EXERCISES: Record<string, Exercise> = {
  'bench-press-barbell': { name: 'Bench press', main: ['chest'], assist: ['triceps', 'front-deltoids'], aliases: ['supino-reto-barra'] },
  'chest-press-machine': { name: 'Chest press', main: ['chest'], assist: ['triceps', 'front-deltoids'], aliases: ['supino-sentado-maquina'] },
  'incline-bench-press-dumbbell': { name: 'Incline dumbbell press', main: ['chest'], assist: ['front-deltoids', 'triceps'], aliases: ['supino-inclinado-halter'] },
  'incline-chest-press-machine': { name: 'Incline chest press', main: ['chest'], assist: ['front-deltoids', 'triceps'], aliases: ['supino-inclinado-maquina'] },
  'chest-fly-machine': { name: 'Chest fly', main: ['chest'], aliases: ['crucifixo-maquina'] },
  'rear-delt-reverse-fly-machine': { name: 'Reverse fly', main: ['back-deltoids'], assist: ['upper-back'], aliases: ['crucifixo-invertido-maquina'] },
  'seated-dip-machine': { name: 'Seated dip', main: ['triceps'], assist: ['chest'], aliases: ['mergulho-sentado-maquina'] },
  'lat-pulldown-cable': { name: 'Lat pulldown', main: ['upper-back'], assist: ['biceps'], aliases: ['puxada-frente-maquina', 'puxada-alta-cabo'] },
  'lat-pulldown-machine': { name: 'Machine pulldown', main: ['upper-back'], assist: ['biceps'], aliases: ['puxada-alta-maquina'] },
  'seated-cable-row': {
    name: 'Seated row', main: ['upper-back'], assist: ['biceps', 'back-deltoids'],
    aliases: ['remada-sentada-cabo', 'remada-sentada-cabo-pega-reta', 'remada-sentada-com-pegada-em-v-cabo'],
  },
  'rope-row-seated': { name: 'Rope row', main: ['upper-back'], assist: ['back-deltoids'], aliases: ['remada-corda-sentado'] },
  't-bar-row': { name: 'T-bar row', main: ['upper-back'], assist: ['biceps', 'lower-back'], aliases: ['remada-cavalinho-landmine'] },
  'shoulder-press-machine': {
    name: 'Shoulder press', main: ['front-deltoids'], assist: ['triceps'], aliases: ['desenvolvimento-ombro-maquina', 'desenvolvimento-de-ombros-sentado-maquina'],
  },
  'shoulder-press-dumbbell': { name: 'Dumbbell shoulder press', main: ['front-deltoids'], assist: ['triceps'], aliases: ['desenvolvimento-ombro-halteres', 'shoulder-press-halter'] },
  'lateral-raise-dumbbell': { name: 'Lateral raise', main: ['front-deltoids'], aliases: ['elevacao-lateral-halter'] },
  'ez-bar-curl': { name: 'EZ-bar curl', main: ['biceps'], assist: ['forearm'], aliases: ['rosca-direta-barra-w'] },
  'bicep-curl-dumbbell': { name: 'Dumbbell curl', main: ['biceps'], assist: ['forearm'], aliases: ['rosca-direta-halteres', 'rosca-biceps-halteres', 'rosca-direta-halter'] },
  'reverse-curl-dumbbell': { name: 'Reverse curl', main: ['forearm'], assist: ['biceps'], aliases: ['rosca-invertida-halter'] },
  'triceps-pushdown': { name: 'Triceps pushdown', main: ['triceps'], aliases: ['triceps-na-polia'] },
  'leg-press': { name: 'Leg press', main: ['quadriceps'], assist: ['gluteal'], aliases: ['leg-press-horizontal-maquina'] },
  'squat-barbell': { name: 'Squat', main: ['quadriceps', 'gluteal'], assist: ['lower-back'], aliases: ['agachamento-barra'] },
  'leg-extension-machine': { name: 'Leg extension', main: ['quadriceps'], aliases: ['cadeira-extensora', 'cadeira-extensora-maquina'] },
  'leg-curl-machine': { name: 'Leg curl', main: ['hamstring'], aliases: ['cadeira-flexora', 'cadeira-flexora-maquina'] },
  'hip-abduction-machine': { name: 'Hip abduction', main: ['abductors'], assist: ['gluteal'], aliases: ['cadeira-abdutora-maquina'] },
  'hip-adduction-machine': { name: 'Hip adduction', main: ['adductor'], aliases: ['cadeira-adutora-maquina'] },
  'calf-extension-machine': { name: 'Calf extension', main: ['calves'], aliases: ['extensao-de-panturrilha-maquina'] },
  'standing-calf-raise-dumbbell': { name: 'Standing calf raise', main: ['calves'], aliases: ['elevacao-de-panturrilha-em-pe-halter'] },
  'calf-press-machine': { name: 'Leg press calf raise', main: ['calves'], aliases: ['panturrilha-no-leg-press'] },
  'seated-calf-raise': { name: 'Seated calf raise', main: ['calves'], aliases: ['panturrilha-sentado-maquina'] },
  'crunch-machine': { name: 'Machine crunch', main: ['abs'], aliases: ['abdominal-maquina'] },
  'crunch-weighted': { name: 'Weighted crunch', main: ['abs'], assist: ['obliques'], aliases: ['abdominal-tradicional-com-peso'] },
};
const ALIASES = new Map(Object.entries(EXERCISES).flatMap(([key, e]) => e.aliases.map((a) => [a, key] as const)));

/** Accepts a Hevy title in either language or a key from the workspace CSV. */
export const exerciseKey = (title: string) => {
  const key = slug(title);
  return ALIASES.get(key) ?? key;
};

export const exerciseName = (key: string) => {
  const plain = key.replaceAll('-', ' ');
  return EXERCISES[key]?.name ?? plain[0].toUpperCase() + plain.slice(1);
};

/** Direct sets count one, assisting muscles count half. */
export function musclesOf(key: string): [Muscle, number][] {
  const found = EXERCISES[key];
  if (!found) return [];
  return [...found.main.map((m) => [m, 1] as [Muscle, number]), ...(found.assist ?? []).map((m) => [m, 0.5] as [Muscle, number])];
}

/** A dumbbell load is the sum of both hands. Some athletes logged one hand until a date. */
export const realLoad = (key: string, date: string, load: number | null) =>
  load !== null && date < (ATHLETE.perDumbbellUntil[key] ?? '') ? load * 2 : load;

export const SPORTS: Record<string, string> = {
  strength: 'Gym', run: 'Running', treadmill: 'Treadmill', cycling: 'Cycling', spinning: 'Spinning', canoe: 'Canoeing',
  volleyball: 'Volleyball', walk: 'Walking', elliptical: 'Elliptical', 'rowing-machine': 'Rowing', other: 'Other',
};

/** Cardio logged inside a Hevy workout, and the sport names used in the workspace CSV. */
const SPORT_ALIASES: Record<string, string> = {
  caminhada: 'walk', walking: 'walk', esteira: 'treadmill', passadeira: 'treadmill', treadmill: 'treadmill', corrida: 'run', running: 'run',
  spinning: 'spinning', ciclismo: 'cycling', cycling: 'cycling', 'bicicleta-ergometrica': 'cycling', eliptico: 'elliptical', 'elliptical-trainer': 'elliptical',
  'remo-maquina': 'rowing-machine', 'rowing-machine': 'rowing-machine', canoa: 'canoe', volei: 'volleyball',
};
export const sportOf = (title: string): string | undefined => SPORT_ALIASES[slug(title)];
