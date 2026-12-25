/**
 * Los waypoints con curvas, giro gradual, un punto al que mirar, y velocidad, zoom o grabación por
 * punto: qué puntos se pasan sin detenerse, la trayectoria que de verdad se vuela y sus tiempos.
 * Igual que WaypointPath.kt y WaypointPlan.kt en la app. No importa nada: planner.js le pasa sus
 * herramientas (Geo, MotionTimes…), para que los dos no se importen uno al otro.
 */
export function waypointTools({ Geo, projection, MotionTimes, angleDifference, travelOffset, waypointHeading, photoSeconds, captureInterval, slowestSpeed, TURN_SECONDS }) {
  const rad = (d) => (d * Math.PI) / 180;
  const deg = (r) => (r * 180) / Math.PI;
  const minus = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
  const plus = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k });
  const size = (v) => Math.hypot(v.x, v.y);
  const bearingOf = (v) => Geo.normalize(deg(Math.atan2(v.x, v.y)));
  const unit = (bearing) => ({ x: Math.sin(rad(bearing)), y: Math.cos(rad(bearing)) });
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  /** El punto al que mira durante todo el recorrido, si lo tiene puesto. */
  const targetOf = (c) => (c.heading === "poi" ? (c.poi ?? null) : null);

  /** Cómo se parte un recorrido: en qué puntos se detiene, cuáles pasa de largo y cómo sale de cada uno. */
  const WaypointRuns = {
    MAX_CURVE: 50,
    MAX_ZOOM: 4,
    /** Una curva más corta que esto (m) no se puede volar: se detiene en el punto. */
    MIN_CURVE: 0.5,
    /** Si casi no gira (grados), pasa recto; si casi se devuelve, se detiene. */
    STRAIGHT_TURN: 2,
    SHARPEST_TURN: 170,

    /** Si el componente usa algo de lo nuevo; si no, se calcula por el camino de siempre. */
    flows: (c) =>
      c.curve > 0 ||
      Boolean(c.smooth) ||
      targetOf(c) !== null ||
      (c.zoom ?? null) !== null ||
      c.points.some((p) => p.curve > 0 || (p.speed ?? null) !== null || (p.zoom ?? null) !== null || p.action === "videoStart" || p.action === "videoStop"),

    /** Los puntos en metros, sobre el plano que empieza en el primero. */
    local(c) {
      if (!c.points.length) return [];
      const pr = projection(c.points[0].position);
      return c.points.map((p) => pr.toLocal(p.position));
    },

    /** Cuánto gira el camino en el punto `i` (grados, + = a la derecha). */
    turnAt: (local, i) => angleDifference(bearingOf(minus(local[i], local[i - 1])), bearingOf(minus(local[i + 1], local[i]))),

    /**
     * A cuántos metros del punto `i` empieza y termina su curva: la pedida, sin pasar de la mitad de
     * los tramos vecinos. 0 = se detiene ahí.
     */
    tangency(c, local, i) {
      const point = c.points[i];
      const asked = point.curve ?? c.curve ?? 0;
      if (i <= 0 || i >= c.points.length - 1 || !(asked > 0) || point.action !== "none") return 0;
      // Con rumbo propio se detiene a girar, salvo que gire poco a poco o mire siempre a un punto.
      if ((point.heading ?? null) !== null && !c.smooth && targetOf(c) === null) return 0;
      const t = Math.min(asked, Math.min(size(minus(local[i], local[i - 1])), size(minus(local[i + 1], local[i]))) / 2);
      if (t < WaypointRuns.MIN_CURVE || Math.abs(WaypointRuns.turnAt(local, i)) > WaypointRuns.SHARPEST_TURN) return 0;
      return t;
    },

    /** Si pasa por el punto `i` sin detenerse. */
    passes: (c, i) => i > 0 && i < c.points.length - 1 && WaypointRuns.tangency(c, WaypointRuns.local(c), i) > 0,

    /** El recorrido, de parada en parada: [{ from, to, curved }]. Con `curved` sigue una trayectoria. */
    runs(c) {
      const local = WaypointRuns.local(c);
      const runs = [];
      let from = 0;
      for (let i = 1; i < c.points.length; i++) {
        if (WaypointRuns.tangency(c, local, i) > 0) continue;
        // Subir o bajar sin moverse del sitio no es una trayectoria.
        const moves = size(minus(local[i], local[from])) > MotionTimes.ARRIVAL;
        runs.push({ from, to: i, curved: i - from > 1 || ((Boolean(c.smooth) || targetOf(c) !== null) && moves) });
        from = i;
      }
      return runs;
    },

    /** Velocidad del tramo que sale del punto `i`. */
    speedFrom: (c, i) => clamp(c.points[i].speed ?? c.speed, slowestSpeed(c), MotionTimes.MAX_SPEED),

    /**
     * El recorrido al revés: cada tramo sigue con su velocidad, y se graba el mismo pedazo (donde
     * empezaba, ahora para).
     */
    reversed: (points) =>
      points.map((_, i) => {
        const point = points[points.length - 1 - i];
        const action = { videoStart: "videoStop", videoStop: "videoStart" }[point.action] ?? point.action;
        return { ...point, speed: points[points.length - 2 - i]?.speed ?? null, action };
      }),

    /** Inclinación de la cámara para que apunte a `height` m sobre el despegue, desde `from` a `altitude` m. */
    aimPitch: (from, altitude, target, height) => clamp(-deg(Math.atan2(altitude - height, Math.max(1, size(minus(target, from))))), -90, 30),

    /** Inclinación con la que la cámara llega al primer punto. */
    firstPitch: (c) => (c.points.length ? WaypointRuns.pitchAt(c, 0) : c.gimbalPitch),

    /** La inclinación de la cámara detenido en el punto `i`: la suya, o la que apunta al punto al que mira. */
    pitchAt(c, i) {
      const point = c.points[i];
      const target = targetOf(c);
      if ((point.gimbalPitch ?? null) !== null || target === null || (c.poiAltitude ?? null) === null) return point.gimbalPitch ?? c.gimbalPitch;
      return WaypointRuns.aimPitch({ x: 0, y: 0 }, point.altitude, projection(point.position).toLocal(target), c.poiAltitude);
    },

    /** El zoom con el que sale de cada punto: el suyo, el del componente o el que ya traía; null = sin cambiar. */
    zooms(c) {
      let zoom = null;
      return c.points.map((point) => (zoom = point.zoom ?? c.zoom ?? zoom));
    },
  };

  /** Cada cuántos metros se toma una muestra en las curvas y, como mucho, en las rectas. */
  const CURVE_STEP = 1;
  const STRAIGHT_STEP = 5;
  /** Y en las curvas cerradas, al menos una cada tantos grados. */
  const CURVE_DEGREES = 15;
  /** Lo más fuerte que se inclina en una curva (m/s²). */
  const LATERAL = 1.5;
  /** Lo más rápido que sube o baja avanzando (m/s) y que gira mientras vuela (°/s). */
  const CLIMB = 2.5;
  const TURN = 35;
  /** Lo más lento que avanza por esos límites (m/s). */
  const SLOWEST = 0.05;

  /** Un valor por muestra: `value` recibe el tramo, cuánto lleva de él (de 0 a 1) y la muestra. */
  function perLeg(marks, distances, value) {
    let j = 0;
    return distances.map((d, k) => {
      while (j < marks.length - 2 && k >= marks[j + 1]) j++;
      const from = distances[marks[j]];
      const to = distances[marks[j + 1]];
      return value(j, to > from ? clamp((d - from) / (to - from), 0, 1) : 1, k);
    });
  }

  /** Distancia de `p` al segmento de `a` a `b`. */
  function distanceTo(p, a, b) {
    const d = minus(b, a);
    const f = clamp((d.x * (p.x - a.x) + d.y * (p.y - a.y)) / Math.max(1e-9, d.x * d.x + d.y * d.y), 0, 1);
    return size(minus(plus(a, d, f), p));
  }

  /** Hacia dónde mira en cada muestra: al punto, hacia donde vuela o, gradual, del rumbo de un punto al del siguiente. */
  function headingsOf(c, run, positions, distances, courses, marks, target) {
    const travel = courses.map((course) => course + travelOffset(c.heading));
    if (target) {
      // Encima mismo del punto no hay hacia dónde mirar: se queda como iba.
      let last = travel[0];
      return positions.map((p) => {
        const to = minus(target, p);
        if (size(to) > 1) last += angleDifference(last, bearingOf(to));
        return last;
      });
    }
    if (!c.smooth) return travel;
    let turned = 0;
    let leg = -1;
    let last = null;
    return perLeg(marks, distances, (j, f, k) => {
      const from = c.points[run.from + j].heading ?? null;
      const to = c.points[run.from + j + 1].heading ?? null;
      const start = marks[j];
      if (j !== leg) {
        leg = j;
        turned = angleDifference(from ?? travel[start], to ?? travel[start]);
      }
      // Si un punto no tiene rumbo propio, el suyo es hacia donde vuela, que cambia en la curva.
      const moved = travel[k] - travel[start];
      const heading = (from ?? travel[k]) + f * (turned + (to === null ? moved : 0) - (from === null ? moved : 0));
      last = last === null ? heading : last + angleDifference(last, heading);
      return last;
    });
  }

  /**
   * La trayectoria de una corrida, en muestras: rectas y arcos, con la altura, hacia dónde mira, la
   * cámara, el zoom, la velocidad y el tiempo en cada una. Con los puntos en `local` (m).
   */
  function waypointPath(c, run, local, target = null) {
    const positions = [local[run.from]];
    const distances = [0];
    const courses = [];
    let toward = [];
    const marks = [0];
    const radii = [];
    const add = (p, course, leg, radius) => {
      distances.push(distances.at(-1) + size(minus(p, positions.at(-1))));
      positions.push(p);
      courses.push(course);
      toward.push(leg);
      radii.push(radius);
    };
    // Media curva del punto i: la primera llega hasta su mitad y la segunda sale de ahí.
    const halfCurve = (i, course, second, leg) => {
      const t = WaypointRuns.tangency(c, local, i);
      const turn = WaypointRuns.turnAt(local, i);
      if (Math.abs(turn) < WaypointRuns.STRAIGHT_TURN) return;
      const radius = t / Math.tan(rad(Math.abs(turn)) / 2);
      const half = Math.abs(turn) / 2;
      const n = Math.max(1, Math.ceil((radius * rad(half)) / CURVE_STEP - 1e-9), Math.ceil(half / CURVE_DEGREES - 1e-9));
      const ahead = unit(bearingOf(minus(local[i], local[i - 1])));
      const sign = Math.sign(turn);
      const side = { x: ahead.y * sign, y: -ahead.x * sign };
      const start = plus(local[i], ahead, -t);
      for (let k = 1; k <= n; k++) {
        const angle = (half * k) / n + (second ? half : 0);
        const a = rad(angle);
        add(plus(plus(start, ahead, radius * Math.sin(a)), side, radius * (1 - Math.cos(a))), course + sign * angle, leg, radius);
      }
    };

    let course = bearingOf(minus(local[run.from + 1], local[run.from]));
    courses.push(course);
    for (let j = run.from; j < run.to; j++) {
      const ahead = unit(bearingOf(minus(local[j + 1], local[j])));
      const curveIn = j > run.from && Math.abs(WaypointRuns.turnAt(local, j)) >= WaypointRuns.STRAIGHT_TURN;
      if (j > run.from) {
        const turn = WaypointRuns.turnAt(local, j);
        if (curveIn) halfCurve(j, course, true, j + 1);
        course += turn;
      }
      const curveOut = j + 1 !== run.to && Math.abs(WaypointRuns.turnAt(local, j + 1)) >= WaypointRuns.STRAIGHT_TURN;
      // La recta, desde donde acaba una curva hasta donde empieza la siguiente.
      const from = curveIn ? plus(local[j], ahead, WaypointRuns.tangency(c, local, j)) : local[j];
      const to = curveOut ? plus(local[j + 1], ahead, -WaypointRuns.tangency(c, local, j + 1)) : local[j + 1];
      const d = minus(to, from);
      const length = d.x * ahead.x + d.y * ahead.y;
      if (length > 0.01) {
        // Cerca del punto al que mira, el rumbo cambia rápido: ahí van más seguidas.
        // Y subiendo muy empinado avanza tan despacio que frenar en los últimos 5 m contaría el doble de tiempo.
        const leg = minus(local[j + 1], local[j]);
        const steep = Math.abs(c.points[j + 1].altitude - c.points[j].altitude) > Math.hypot(leg.x, leg.y);
        const near = target ? clamp(distanceTo(target, from, to) / 4, CURVE_STEP, STRAIGHT_STEP) : STRAIGHT_STEP;
        const step = steep ? CURVE_STEP : near;
        const n = Math.max(1, Math.ceil(length / step - 1e-9));
        for (let k = 1; k <= n; k++) add(plus(from, d, k / n), course, j + 1, Infinity);
      }
      if (curveOut) halfCurve(j + 1, course, false, j + 1);
      marks.push(positions.length - 1);
    }
    // La muestra de donde sale va hacia el segundo punto; la última, hacia el mismo final.
    toward = [...toward, toward.at(-1)];

    // La altura cambia pareja con lo recorrido entre un punto y el siguiente.
    const altitudes = perLeg(marks, distances, (j, f) => {
      const a = c.points[run.from + j].altitude;
      return a + (c.points[run.from + j + 1].altitude - a) * f;
    });
    const headings = headingsOf(c, run, positions, distances, courses, marks, target);
    const height = target ? (c.poiAltitude ?? null) : null;
    const pitches = perLeg(marks, distances, (j, f, k) => {
      const a = c.points[run.from + j].gimbalPitch ?? c.gimbalPitch;
      const b = c.points[run.from + j + 1].gimbalPitch ?? c.gimbalPitch;
      if (height !== null) return WaypointRuns.aimPitch(positions[k], altitudes[k], target, height);
      return c.smooth ? a + (b - a) * f : a;
    });
    const points = WaypointRuns.zooms(c);
    const zooms = perLeg(marks, distances, (j, f) => {
      const a = points[run.from + j];
      const b = points[run.from + j + 1];
      if (!c.smooth || b === null) return a;
      return (a ?? 1) + (b - (a ?? 1)) * f;
    });

    // Lo más rápido que puede ir de cada muestra a la siguiente…
    const limits = radii.map((radius, k) => {
      const meters = distances[k + 1] - distances[k];
      const climb = Math.abs(altitudes[k + 1] - altitudes[k]);
      const turn = Math.abs(headings[k + 1] - headings[k]);
      let limit = WaypointRuns.speedFrom(c, toward[k] - 1);
      if (climb > 0) limit = Math.min(limit, (CLIMB * meters) / climb);
      if (turn > 0) limit = Math.min(limit, (TURN * meters) / turn);
      if (radius < Infinity) limit = Math.min(limit, Math.sqrt(LATERAL * radius));
      return Math.max(limit, SLOWEST);
    });
    // …y lo que alcanza a acelerar y a frenar entre una y otra.
    const last = positions.length - 1;
    const speeds = positions.map((_, k) => (k === 0 ? Math.min(limits[0], MotionTimes.START_SPEED) : k === last ? 0 : Math.min(limits[k - 1], limits[k])));
    for (let k = 1; k <= last; k++) speeds[k] = Math.min(speeds[k], Math.sqrt(speeds[k - 1] ** 2 + 2 * MotionTimes.ACCELERATION * (distances[k] - distances[k - 1])));
    for (let k = last - 1; k >= 0; k--) speeds[k] = Math.min(speeds[k], Math.sqrt(speeds[k + 1] ** 2 + 2 * MotionTimes.ACCELERATION * (distances[k + 1] - distances[k])));
    const times = [0];
    for (let k = 1; k <= last; k++) times.push(times[k - 1] + (2 * (distances[k] - distances[k - 1])) / (speeds[k - 1] + speeds[k]));

    return { positions, distances, altitudes, courses, headings, pitches, zooms, limits, speeds, times, toward, marks, gradualPitch: Boolean(c.smooth) || height !== null };
  }

  const WaypointPlanner = {
    /** Lo que tarda la cámara en empezar o en parar de grabar (s), quieto en el punto. */
    VIDEO_SECONDS: 1,

    /**
     * El recorrido, los tiempos y las fotos, movimiento a movimiento y en el orden en que los vuela el
     * piloto automático. Cada uno de `moves` va del punto `from` al `to` de `path`, o hace algo quieto
     * ahí: { kind, from, to, seconds, point, heading, turn, pitch, tilt, zoom, cruise, recording }.
     */
    plan(c) {
      const pr = projection(c.points[0].position);
      const local = WaypointRuns.local(c);
      const aimed = targetOf(c);
      const target = aimed ? pr.toLocal(aimed) : null;
      const zooms = WaypointRuns.zooms(c);
      const path = [c.points[0].position];
      const altitudes = [c.points[0].altitude];
      const moves = [];
      let heading = null;
      let pitch = WaypointRuns.firstPitch(c);
      // Cambia al llegar a cada punto: hacia él todavía va con el de antes.
      let zoom = zooms[0];
      let recording = c.captureMode === "video";
      let photos = 0;

      const add = (kind, seconds, point, { turnTo = null, cruise = null, tilt = 0, moved = false } = {}) => {
        const here = path.length - 1;
        const from = heading;
        const turn = turnTo !== null && from !== null ? angleDifference(from, turnTo) : 0;
        if (turnTo !== null) heading = turnTo;
        if (seconds > 0) moves.push({ kind, from: moved ? here - 1 : here, to: here, seconds, point, heading: from ?? turnTo, turn, pitch, tilt, zoom, cruise, recording });
        pitch += tilt;
      };
      const go = (position, altitude) => {
        path.push(position);
        altitudes.push(altitude);
      };
      const aim = (i, altitude) => (target && (c.poiAltitude ?? null) !== null ? WaypointRuns.aimPitch(local[i], altitude, target, c.poiAltitude) : null);

      const stop = (i, turned) => {
        const point = c.points[i];
        pitch = point.gimbalPitch ?? aim(i, point.altitude) ?? c.gimbalPitch;
        zoom = zooms[i];
        if ((point.heading ?? null) !== null && !turned) add("turn", TURN_SECONDS, i, { turnTo: point.heading });
        if (point.action === "photo") {
          if (c.captureMode !== "video") {
            recording = false;
            add("photo", photoSeconds(c.photoSize, c.drone), i, { turnTo: waypointHeading(c, i) });
            photos++;
          }
        } else if (point.action === "hover") {
          add("wait", point.hoverSeconds, i);
        } else if (point.action === "videoStart" || point.action === "videoStop") {
          const start = point.action === "videoStart";
          if (c.captureMode !== "photo" && recording !== start) {
            add("wait", WaypointPlanner.VIDEO_SECONDS, i);
            recording = start;
          }
        }
      };

      stop(0, false);
      for (const run of WaypointRuns.runs(c)) {
        const from = c.points[run.from];
        const to = c.points[run.to];
        if (run.curved) {
          const flown = waypointPath(c, run, local, target);
          const first = Geo.normalize(flown.headings[0]);
          if (heading !== null) add("turn", MotionTimes.turn(angleDifference(heading, flown.headings[0])), run.from, { turnTo: first });
          const settle = MotionTimes.settle(Math.max(...flown.speeds));
          for (let k = 1; k < flown.positions.length; k++) {
            const end = k === flown.positions.length - 1;
            go(end ? to.position : pr.toGeo(flown.positions[k]), flown.altitudes[k]);
            moves.push({
              kind: "fly",
              from: path.length - 2,
              to: path.length - 1,
              seconds: flown.times[k] - flown.times[k - 1] + (end ? settle : 0),
              point: flown.toward[k - 1],
              heading: Geo.normalize(flown.headings[k - 1]),
              turn: flown.headings[k] - flown.headings[k - 1],
              pitch: flown.pitches[k - 1],
              tilt: flown.gradualPitch ? flown.pitches[k] - flown.pitches[k - 1] : 0,
              zoom: flown.zooms[k - 1],
              cruise: null,
              recording,
            });
          }
          heading = Geo.normalize(flown.headings.at(-1));
          stop(run.to, Boolean(c.smooth));
          continue;
        }
        // Un tramo recto como los de siempre: sube antes, gira si hace falta, vuela y baja al llegar.
        const meters = Geo.distance(from.position, to.position);
        const climb = to.altitude - from.altitude;
        if (size(minus(local[run.to], local[run.from])) <= MotionTimes.ARRIVAL) {
          const end = aim(run.to, to.altitude);
          go(to.position, to.altitude);
          add("climb", MotionTimes.climb(climb), run.to, { turnTo: c.smooth ? (to.heading ?? null) : null, tilt: end !== null ? end - pitch : 0, moved: true });
          stop(run.to, Boolean(c.smooth));
          continue;
        }
        if (!c.terrainFollow && MotionTimes.climb(Math.max(0, climb)) > 0) {
          go(from.position, to.altitude);
          add("climb", MotionTimes.climb(climb), run.to, { moved: true });
        }
        const bearing = Geo.normalize(Geo.bearing(from.position, to.position) + travelOffset(c.heading));
        if (heading !== null) add("turn", MotionTimes.turn(angleDifference(heading, bearing)), run.from, { turnTo: bearing });
        heading = bearing;
        const falls = !c.terrainFollow && MotionTimes.climb(Math.max(0, -climb)) > 0;
        go(to.position, falls ? from.altitude : to.altitude);
        const speed = WaypointRuns.speedFrom(c, run.from);
        add("fly", MotionTimes.straight(meters, speed), run.to, { cruise: speed, moved: true });
        if (falls) {
          go(to.position, to.altitude);
          add("climb", MotionTimes.climb(climb), run.to, { moved: true });
        }
        stop(run.to, false);
      }
      const flying = moves.reduce((sum, m) => sum + (m.kind === "fly" ? m.seconds : 0), 0);
      if (c.captureMode === "photo" && flying > 0) photos += Math.floor(flying / captureInterval(c)) + 1;
      return { path, altitudes, lengthMeters: Geo.pathLength(path), durationSeconds: moves.reduce((sum, m) => sum + m.seconds, 0), photoCount: photos, moves };
    },

    /** Cada foto: cuándo (s desde que empieza el componente), dónde y a cuántos metros del inicio. */
    shots(c, plan) {
      const out = [];
      let time = 0;
      let walked = 0;
      let flying = 0;
      let next = 0;
      const every = captureInterval(c);
      const total = plan.moves.reduce((sum, m) => sum + (m.kind === "fly" ? m.seconds : 0), 0);
      const count = c.captureMode === "photo" && total > 0 ? Math.floor(total / every) + 1 : 0;
      for (const move of plan.moves) {
        const a = plan.path[move.from];
        const b = plan.path[move.to];
        const length = Geo.distance(a, b);
        if (move.kind === "photo") out.push({ time: time + move.seconds, position: a, along: walked });
        if (move.kind === "fly") {
          while (next < count && next * every <= flying + move.seconds + 1e-9) {
            const t = clamp(next * every - flying, 0, move.seconds);
            const f = move.cruise !== null && length > 0 ? Math.min(1, MotionTimes.along(t, length, move.cruise)[0] / length) : t / move.seconds;
            out.push({ time: time + t, position: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], along: walked + length * f });
            next++;
          }
          flying += move.seconds;
        }
        walked += length;
        time += move.seconds;
      }
      return out;
    },
  };

  const round1 = (x) => Math.round(x * 10) / 10;

  /** Lo que comparten los formatos de otras apps (Litchi, DJI y Dronelink), igual que WaypointImport.kt. */
  const WaypointImport = {
    /** DJI pasa por el punto sin detenerse y no dice desde dónde: aquí es una curva de estos metros. */
    PASS_CURVE: 5,

    /**
     * `c` con la velocidad y la curva que trae cada punto. Lo que es igual en todos queda en el
     * recorrido, y en el punto solo lo que es distinto. El último no sale hacia ningún lado, y en el
     * primero y el último nunca hay curva.
     */
    withPoints(c, speeds, curves) {
      const last = c.points.length - 1;
      // Una curva más corta que la mínima que se vuela es como detenerse.
      const curve = (meters) => {
        const m = round1(Math.min(WaypointRuns.MAX_CURVE, meters || 0));
        return m < WaypointRuns.MIN_CURVE ? 0 : m;
      };
      const inner = curves.slice(1, Math.max(1, last)).map(curve);
      const common = inner.length && inner.every((m) => m === inner[0]) ? inner[0] : null;
      const points = c.points.map((point, i) => {
        const speed = speeds[i] > 0 && i < last ? round1(clamp(speeds[i], 0.5, 15)) : null;
        const own = common === null && i > 0 && i < last ? inner[i - 1] : 0;
        return { ...point, speed: speed !== null && Math.abs(speed - c.speed) >= 0.05 ? speed : null, curve: own > 0 ? own : null };
      });
      return { ...c, curve: common ?? 0, points };
    },

    /** El valor que es el mismo en todos los puntos; null si alguno no tiene o es otro. */
    common(values) {
      const key = JSON.stringify(values[0] ?? null);
      return key !== "null" && values.every((v) => JSON.stringify(v ?? null) === key) ? values[0] : null;
    },

    /** Lo que tiene un recorrido y Dronelink no lleva, para la nota al exportar (vacío = pasa todo). */
    missingInDronelink(c) {
      const list = [];
      if (c.points.some((_, i) => WaypointRuns.passes(c, i))) list.push("las curvas");
      if (c.points.some((p) => (p.speed ?? null) !== null)) list.push("la velocidad de cada punto");
      if ((c.zoom ?? null) !== null || c.points.some((p) => (p.zoom ?? null) !== null)) list.push("el zoom");
      if (c.points.some((p) => p.action === "videoStart" || p.action === "videoStop")) list.push("empezar y parar de grabar");
      return list;
    },
  };

  /** 4, 4.5: un decimal solo si hace falta. */
  const num = (value) => String(round1(value));
  const puntos = (n) => (n === 1 ? "1 punto" : `${n} puntos`);
  const passing = (c) => {
    const local = WaypointRuns.local(c);
    return c.points.filter((_, i) => WaypointRuns.tangency(c, local, i) > 0).length;
  };

  /**
   * Los textos del editor: qué va a hacer el dron con lo que se escogió. Los mismos que
   * WaypointTexts.kt, salvo que aquí se hace clic.
   */
  const WaypointTexts = {
    ZOOM: "El Mini 4 Pro llega a 2x en fotos de 12 MP, 1x en 48 MP, 3x en video 4K y 4x en Full HD. Es digital: recorta la imagen, no da más detalle",

    speed: (c) => (passing(c) > 0 ? "Entre un punto y el siguiente; baja sola en las curvas cerradas" : "Entre un punto y el siguiente; frena en cada uno"),

    /** Ayuda de «Curvas» del recorrido. */
    curves(c) {
      if (!(c.curve > 0)) return "0 = se detiene en cada punto. Con más metros, empieza la curva antes de llegar y pasa sin detenerse";
      const n = passing(c);
      const inner = c.points.length - 2;
      const now =
        inner <= 0
          ? "Hacen falta 3 puntos para que haya una curva"
          : n === 0
            ? "Ahora se detiene en todos: en los puntos con acción o con rumbo propio siempre se detiene"
            : n < inner
              ? `Pasa ${puntos(n)} sin detenerse y se detiene en los demás`
              : "Pasa los puntos de en medio sin detenerse";
      return `Empieza la curva ${num(c.curve)} m antes de cada punto, por adentro. La altura va cambiando poco a poco en el camino. ${now}`;
    },

    /** Ayuda de «Giro y cámara graduales». */
    smooth: (c) =>
      targetOf(c) !== null && (c.poiAltitude ?? null) !== null
        ? "Mira siempre al punto: el giro y la cámara ya van solos"
        : c.smooth
          ? "El rumbo y la cámara van cambiando poco a poco de un punto al siguiente"
          : "Apagado: gira y mueve la cámara al llegar a cada punto",

    /** Ayuda de «El dron mira». */
    heading(c) {
      const own = c.smooth ? "En los puntos con rumbo propio, llega ya mirando hacia él" : "En los puntos con rumbo propio, gira al llegar";
      if (c.heading === "poi") {
        return targetOf(c) === null
          ? "Haz clic en el mapa donde está lo que quieres mirar. Mientras tanto, mira hacia donde vuela"
          : "Siempre al punto marcado en el mapa. Arrastra el ojo para moverlo";
      }
      if (c.heading === "forward") return `Hacia donde vuela. ${own}`;
      return `A la ${c.heading === "left" ? "izquierda" : "derecha"}: vuela de lado, como un travelling. ${own}`;
    },

    /** Ayuda de «Altura del punto» al que mira. */
    targetAltitude: (c) =>
      (c.poiAltitude ?? null) === null
        ? "Vacía: la cámara usa la inclinación de cada punto. Con una altura sobre el despegue, la cámara también le apunta sola"
        : "Sobre el despegue. La cámara le apunta sola todo el camino",

    /** Ayuda de «Mientras vuela». */
    capture(c) {
      const photos = c.points.filter((p) => p.action === "photo").length;
      const records = c.points.some((p) => p.action === "videoStart");
      if ((c.hyperlapse ?? null) !== null) return "Fotos parejas en todo el recorrido, despacio, para armar con ellas un video acelerado";
      if (c.captureMode === "photo") return "Fotos cada cierto tiempo, además de las de los puntos con foto";
      if (c.captureMode === "video") return photos ? "Graba todo el recorrido; los puntos con foto no toman foto" : "Graba todo el recorrido";
      if (records && photos) return `Solo las fotos de los puntos con foto (${photos}) y la grabación desde los puntos con «Empezar a grabar»`;
      if (records) return "Solo graba desde los puntos con «Empezar a grabar»";
      if (photos) return `Solo las fotos de los puntos con foto (${photos})`;
      return "Para tomar fotos o grabar un trozo, escógelo en «Al llegar» de algún punto";
    },

    /** Ayuda de «Al llegar» en el punto `i`. */
    action(c, i) {
      const timed = c.captureMode === "photo" ? "Con fotos mientras vuela no graba: quita las fotos en «Mientras vuela»" : null;
      const video = c.captureMode === "video";
      switch (c.points[i].action) {
        case "photo":
          return video ? "Con el componente en video no toma la foto" : "Se detiene, apunta y toma una foto";
        case "hover":
          return "Se queda quieto en el punto";
        case "videoStart":
          return timed ?? (video ? "Se detiene un momento y vuelve a grabar, si antes paró" : "Se detiene un momento y empieza a grabar. Una foto en otro punto detiene la grabación");
        case "videoStop":
          return timed ?? "Se detiene un momento y para de grabar. Si no la paras, para sola al final del recorrido";
        default:
          return WaypointRuns.passes(c, i) ? "Pasa sin detenerse, en curva" : "Sigue al siguiente punto";
      }
    },

    /** Ayuda de «Curva aquí» en el punto `i`: qué va a hacer el dron de verdad. */
    curve(c, i) {
      const point = c.points[i];
      const own = point.curve ?? null;
      const asked = own ?? c.curve ?? 0;
      if (asked <= 0) return own === null ? "Vacía: se detiene, como en el resto del recorrido" : "0 = se detiene aquí";
      const local = WaypointRuns.local(c);
      const meters = WaypointRuns.tangency(c, local, i);
      const now =
        point.action !== "none"
          ? "Aquí se detiene por lo que hace al llegar"
          : meters > 0 && meters < Math.min(asked, WaypointRuns.MAX_CURVE) - 0.05
            ? `Un tramo es corto: la curva empieza a ${num(meters)} m y pasa sin detenerse`
            : meters > 0
              ? "Pasa sin detenerse, cortando la esquina por adentro"
              : (point.heading ?? null) !== null && !c.smooth && targetOf(c) === null
                ? "Aquí se detiene a girar a su rumbo. Con «Giro y cámara graduales» pasa sin detenerse"
                : Math.abs(WaypointRuns.turnAt(local, i)) > WaypointRuns.SHARPEST_TURN
                  ? "Aquí se devuelve casi por donde vino: se detiene"
                  : "Los puntos están demasiado cerca para una curva: se detiene";
      return (own === null ? `Vacía: la del recorrido (${num(c.curve)} m). ` : "") + now;
    },

    /** Lo que un punto tiene distinto de los demás, para su tarjeta (sin la altura ni la acción). */
    card(c, i) {
      const point = c.points[i];
      const list = [];
      if ((point.speed ?? null) !== null) list.push(`sale a ${num(point.speed * 3.6)} km/h`);
      if (WaypointRuns.passes(c, i)) list.push("en curva");
      else if (point.curve === 0 && c.curve > 0) list.push("se detiene");
      if ((point.zoom ?? null) !== null) list.push(`zoom ${num(point.zoom)}x`);
      return list;
    },

    /** Lo que hace al llegar al punto `i`, para la tarjeta; null si nada (o si con lo que toma mientras vuela no lo hace). */
    arrival(c, i) {
      const point = c.points[i];
      const timed = c.captureMode === "photo" || (c.hyperlapse ?? null) !== null;
      switch (point.action) {
        case "photo":
          return c.captureMode === "video" ? null : "foto";
        case "hover":
          return `espera ${Math.round(point.hoverSeconds)} s`;
        case "videoStart":
          return timed ? null : "empieza a grabar";
        case "videoStop":
          return timed ? null : "para de grabar";
        default:
          return null;
      }
    },
  };

  return { WaypointRuns, WaypointPlanner, WaypointImport, WaypointTexts, waypointPath, targetOf };
}
