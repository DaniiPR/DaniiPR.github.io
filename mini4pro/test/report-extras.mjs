// Lo que no está en la misión, armado de los datos de informe.json: un terreno inclinado, la misma
// cuadrícula de la FAA en todas las baldosas, el pronóstico y el vuelo. Igual que en MissionReportTest.kt.
const METERS = 111320;

export function casoExtras({ now, time, terrain, faa, hours, flown }) {
  return {
    now,
    when: time,
    terrain: terrain && { elevation: ([lat, lon]) => terrain.base + terrain.north * (lat - 18.2) * METERS + terrain.east * (lon + 65.9) * METERS },
    faaTile: faa && (() => faa),
    hours,
    flown: flown && { ...flown, samples: flown.samples.map(([seconds, lat, lon, altitude]) => ({ seconds, position: [lat, lon], altitude })) },
  };
}
