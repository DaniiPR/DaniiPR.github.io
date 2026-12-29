;; Lo que cell-kernels.js hace celda por celda, de 16 en 16. En los bloques de 64³: -128 es una celda sin ver; más de cero, aire; lo
;; demás, macizo. Para volver a sacar los bytes que lleva cell-kernels.js: `npx wat2wasm cell-kernels.wat`, en base64.
(module
  (memory (export "memory") 8)

  ;; kinds(cells, out): cómo es cada fila de 64 celdas: 0 de todo, 1 toda sin ver, 2 toda aire lejos de la superficie.
  (func (export "kinds") (param $cells i32) (param $out i32)
    (local $end i32) (local $all v128) (local $x v128)
    (local.set $end (i32.add (local.get $cells) (i32.const 262144)))
    (loop $row
      (local.set $x (v128.load (local.get $cells)))
      ;; Lo que tienen en común y lo que tienen distinto las 64 celdas con la primera.
      (local.set $all (i8x16.splat (i32.load8_s (local.get $cells))))
      (i32.store8 (local.get $out)
        (if (result i32)
          (v128.any_true
            (v128.or
              (v128.or
                (v128.xor (local.get $x) (local.get $all))
                (v128.xor (v128.load offset=16 (local.get $cells)) (local.get $all)))
              (v128.or
                (v128.xor (v128.load offset=32 (local.get $cells)) (local.get $all))
                (v128.xor (v128.load offset=48 (local.get $cells)) (local.get $all)))))
          (then (i32.const 0))
          (else
            (i32.or
              (i32.eq (i32.load8_s (local.get $cells)) (i32.const -128))
              (i32.shl (i32.eq (i32.load8_s (local.get $cells)) (i32.const 127)) (i32.const 1))))))
      (local.set $out (i32.add (local.get $out) (i32.const 1)))
      (br_if $row (i32.lt_u (local.tee $cells (i32.add (local.get $cells) (i32.const 64))) (local.get $end)))))

  ;; scan(cells, kinds, above, over, events, z, slices): recorre de arriba hacia abajo `slices` rebanadas; la más baja es la que empieza en
  ;; `cells`, a la altura `z`. `above` es la rebanada de más arriba y `over` cómo es cada fila de ella; quedan con la última. Donde cambia
  ;; lo que hay, apunta en `events` ocho bytes: columna | lo que empieza (1 aire, 2 macizo, 3 sin ver) << 12 | altura << 16, y la altura
  ;; exacta de la superficie, si es que empieza algo macizo debajo de aire medido (si no, NaN). Da dónde terminó de apuntar.
  (func (export "scan") (param $cells i32) (param $kinds i32) (param $above i32) (param $over i32) (param $events i32) (param $z i32) (param $slices i32) (result i32)
    (local $s i32) (local $y i32) (local $c i32) (local $kind i32) (local $row i32) (local $bits i32) (local $q i32) (local $here i32) (local $was i32) (local $is i32)
    (local $x v128) (local $a v128) (local $all v128) (local $blind v128)
    (local.set $blind (v128.const i8x16 -128 -128 -128 -128 -128 -128 -128 -128 -128 -128 -128 -128 -128 -128 -128 -128))
    (local.set $s (i32.sub (local.get $slices) (i32.const 1)))
    (loop $slice
      (local.set $y (i32.const 0))
      (loop $line
        (block $next
          (local.set $row (i32.add (i32.shl (local.get $s) (i32.const 6)) (local.get $y)))
          (local.set $kind (i32.load8_u (i32.add (local.get $kinds) (local.get $row))))
          (br_if $next
            (i32.and
              (i32.ne (local.get $kind) (i32.const 0))
              (i32.eq (local.get $kind) (i32.load8_u (i32.add (local.get $over) (local.get $y))))))
          (i32.store8 (i32.add (local.get $over) (local.get $y)) (local.get $kind))
          (local.set $all (select (local.get $blind) (i8x16.splat (i32.const 127)) (i32.eq (local.get $kind) (i32.const 1))))
          (local.set $row (i32.add (local.get $cells) (i32.shl (local.get $row) (i32.const 6))))
          (local.set $c (i32.shl (local.get $y) (i32.const 6)))
          (loop $sixteen
            (local.set $x (if (result v128) (local.get $kind) (then (local.get $all)) (else (v128.load (local.get $row)))))
            (local.set $a (v128.load (i32.add (local.get $above) (local.get $c))))
            (local.set $bits
              (i8x16.bitmask
                (v128.or
                  (v128.xor (i8x16.gt_s (local.get $x) (v128.const i32x4 0 0 0 0)) (i8x16.gt_s (local.get $a) (v128.const i32x4 0 0 0 0)))
                  (v128.xor (i8x16.eq (local.get $x) (local.get $blind)) (i8x16.eq (local.get $a) (local.get $blind))))))
            (if (local.get $bits)
              (then
                (loop $change
                  (local.set $q (i32.ctz (local.get $bits)))
                  (local.set $bits (i32.and (local.get $bits) (i32.sub (local.get $bits) (i32.const 1))))
                  (local.set $here
                    (if (result i32) (local.get $kind)
                      (then (select (i32.const -128) (i32.const 127) (i32.eq (local.get $kind) (i32.const 1))))
                      (else (i32.load8_s (i32.add (local.get $row) (local.get $q))))))
                  (local.set $q (i32.add (local.get $q) (local.get $c)))
                  (local.set $was (i32.load8_s (i32.add (local.get $above) (local.get $q))))
                  (local.set $is
                    (select (i32.const 1)
                      (i32.add (i32.const 2) (i32.eq (local.get $here) (i32.const -128)))
                      (i32.gt_s (local.get $here) (i32.const 0))))
                  (i32.store (local.get $events)
                    (i32.or
                      (i32.or (local.get $q) (i32.shl (local.get $is) (i32.const 12)))
                      (i32.shl (i32.add (local.get $z) (local.get $s)) (i32.const 16))))
                  (f32.store offset=4 (local.get $events)
                    (if (result f32) (i32.and (i32.eq (local.get $is) (i32.const 2)) (i32.gt_s (local.get $was) (i32.const 0)))
                      (then
                        (f32.demote_f64
                          (f64.add
                            (f64.convert_i32_s (i32.add (local.get $z) (local.get $s)))
                            (f64.div (f64.convert_i32_s (local.get $here)) (f64.convert_i32_s (i32.sub (local.get $here) (local.get $was)))))))
                      (else (f32.const nan))))
                  (local.set $events (i32.add (local.get $events) (i32.const 8)))
                  (br_if $change (local.get $bits)))))
            (v128.store (i32.add (local.get $above) (local.get $c)) (local.get $x))
            (local.set $row (i32.add (local.get $row) (i32.const 16)))
            (br_if $sixteen (i32.and (local.tee $c (i32.add (local.get $c) (i32.const 16))) (i32.const 63)))))
        (br_if $line (i32.lt_u (local.tee $y (i32.add (local.get $y) (i32.const 1))) (i32.const 64))))
      (br_if $slice (i32.ge_s (local.tee $s (i32.sub (local.get $s) (i32.const 1))) (i32.const 0))))
    (local.get $events))

  ;; close(cells, kinds, heights, site, plain, slab, z, end): rellena lo que nadie vio en las filas que tienen la misma `y`, de la altura `z`
  ;; a `end`; `cells` y `kinds` son los de la primera. `heights` son las 64 alturas de lo más alto (f32); 16 KB más allá están las del suelo
  ;; y otros 16 KB más allá las del techo, NaN donde no hay. `site`: 64 bytes, 0 donde no se modela. `plain`, cinco i32: si se modela en
  ;; todas, y entonces las filas sin ver lejos de toda superficie son todas iguales: desde qué altura es todo aire, hasta cuál es todo
  ;; macizo, y desde cuál hasta cuál es todo aire debajo de una losa.
  (func (export "close") (param $cells i32) (param $kinds i32) (param $columns i32) (param $inside i32) (param $plain i32) (param $slab f32) (param $z i32) (param $end i32)
    (local $c i32) (local $kind i32) (local $q i32) (local $at i32) (local $all i32)
    (local $x v128) (local $site v128) (local $lost v128) (local $out v128) (local $blind v128)
    (local $height v128) (local $top v128) (local $floor v128) (local $roof v128) (local $over v128) (local $away v128) (local $thick v128)
    (local $p0 v128) (local $p1 v128) (local $p2 v128)
    (local.set $blind (i8x16.splat (i32.const -128)))
    (local.set $thick (f32x4.splat (local.get $slab)))
    (local.set $all (i32.load (local.get $plain)))
    (loop $slice
      (local.set $kind (i32.load8_u (local.get $kinds)))
      (block $next
        ;; Todo aire lejos de la superficie: no hay nada que rellenar.
        (br_if $next (i32.and (i32.eq (local.get $kind) (i32.const 2)) (local.get $all)))
        (if (i32.and (i32.eq (local.get $kind) (i32.const 1)) (local.get $all))
          (then
            (local.set $q
              (i32.sub
                (i32.or
                  (i32.ge_s (local.get $z) (i32.load offset=4 (local.get $plain)))
                  (i32.and
                    (i32.ge_s (local.get $z) (i32.load offset=12 (local.get $plain)))
                    (i32.le_s (local.get $z) (i32.load offset=16 (local.get $plain)))))
                (i32.le_s (local.get $z) (i32.load offset=8 (local.get $plain)))))
            (if (local.get $q)
              (then
                (local.set $x (i8x16.splat (i32.mul (local.get $q) (i32.const 127))))
                (v128.store (local.get $cells) (local.get $x))
                (v128.store offset=16 (local.get $cells) (local.get $x))
                (v128.store offset=32 (local.get $cells) (local.get $x))
                (v128.store offset=48 (local.get $cells) (local.get $x))
                (br $next)))))
        (local.set $height (f32x4.splat (f32.convert_i32_s (local.get $z))))
        (local.set $c (i32.const 0))
        (loop $sixteen
          (local.set $site (i8x16.ne (v128.load (i32.add (local.get $inside) (local.get $c))) (v128.const i32x4 0 0 0 0)))
          (local.set $x (v128.load (i32.add (local.get $cells) (local.get $c))))
          (local.set $lost (v128.and (i8x16.eq (local.get $x) (local.get $blind)) (local.get $site)))
          (local.set $x (v128.bitselect (local.get $x) (local.get $blind) (local.get $site)))
          (if (v128.any_true (local.get $lost))
            (then
              (local.set $q (i32.const 0))
              (loop $four
                (local.set $at (i32.add (local.get $columns) (i32.shl (i32.add (local.get $c) (local.get $q)) (i32.const 2))))
                (local.set $top (v128.load (local.get $at)))
                (local.set $floor (v128.load offset=16384 (local.get $at)))
                (local.set $roof (v128.load offset=32768 (local.get $at)))
                ;; La distancia a la superficie más cercana: la de arriba, la de abajo de la losa o la del suelo.
                (local.set $over (f32x4.sub (local.get $height) (local.get $top)))
                (local.set $away
                  (v128.bitselect
                    (f32x4.max (local.get $over)
                      (f32x4.min
                        (f32x4.sub (f32x4.neg (local.get $thick)) (local.get $over))
                        (f32x4.sub (local.get $height) (local.get $floor))))
                    (local.get $over)
                    (f32x4.eq (local.get $floor) (local.get $floor))))
                ;; Un techo visto debajo de una hoja también lleva su losa.
                (local.set $away
                  (v128.bitselect
                    (f32x4.min (local.get $away)
                      (f32x4.max
                        (f32x4.sub (local.get $height) (local.get $roof))
                        (f32x4.sub (f32x4.sub (local.get $roof) (local.get $thick)) (local.get $height))))
                    (local.get $away)
                    (v128.and (f32x4.gt (local.get $away) (v128.const f32x4 0 0 0 0)) (f32x4.lt (local.get $roof) (local.get $top)))))
                ;; A una celda y media de la superficie, 127.
                (local.set $out
                  (i32x4.trunc_sat_f32x4_s
                    (f32x4.max (v128.const f32x4 -127 -127 -127 -127)
                      (f32x4.min (v128.const f32x4 127 127 127 127)
                        (f32x4.mul (local.get $away) (v128.const f32x4 84.6666667 84.6666667 84.6666667 84.6666667))))))
                (if (i32.eqz (local.get $q)) (then (local.set $p0 (local.get $out))))
                (if (i32.eq (local.get $q) (i32.const 4)) (then (local.set $p1 (local.get $out))))
                (if (i32.eq (local.get $q) (i32.const 8)) (then (local.set $p2 (local.get $out))))
                (br_if $four (i32.lt_u (local.tee $q (i32.add (local.get $q) (i32.const 4))) (i32.const 16))))
              (local.set $x
                (v128.bitselect
                  (i8x16.narrow_i16x8_s
                    (i16x8.narrow_i32x4_s (local.get $p0) (local.get $p1))
                    (i16x8.narrow_i32x4_s (local.get $p2) (local.get $out)))
                  (local.get $x)
                  (local.get $lost)))))
          (v128.store (i32.add (local.get $cells) (local.get $c)) (local.get $x))
          (br_if $sixteen (i32.lt_u (local.tee $c (i32.add (local.get $c) (i32.const 16))) (i32.const 64)))))
      (local.set $cells (i32.add (local.get $cells) (i32.const 4096)))
      (local.set $kinds (i32.add (local.get $kinds) (i32.const 64)))
      (br_if $slice (i32.lt_u (local.tee $z (i32.add (local.get $z) (i32.const 1))) (local.get $end)))))

  ;; weigh(to, from, count, weights, end, step): pone en `to` (f32) la suma de `from`, `from + step`, `from + 2 step`... cada uno por su peso;
  ;; los pesos van de `weights` a `end`. Hace `count` números, en grupos de 16.
  (func (export "weigh") (param $to i32) (param $from i32) (param $count i32) (param $weights i32) (param $end i32) (param $step i32)
    (local $w i32) (local $p i32) (local $k v128) (local $a v128) (local $b v128) (local $c v128) (local $d v128)
    (loop $sixteen
      (local.set $p (local.get $from))
      (local.set $w (local.get $weights))
      (local.set $a (v128.const i32x4 0 0 0 0))
      (local.set $b (local.get $a))
      (local.set $c (local.get $a))
      (local.set $d (local.get $a))
      (loop $each
        (local.set $k (v128.load32_splat (local.get $w)))
        (local.set $a (f32x4.add (local.get $a) (f32x4.mul (local.get $k) (v128.load (local.get $p)))))
        (local.set $b (f32x4.add (local.get $b) (f32x4.mul (local.get $k) (v128.load offset=16 (local.get $p)))))
        (local.set $c (f32x4.add (local.get $c) (f32x4.mul (local.get $k) (v128.load offset=32 (local.get $p)))))
        (local.set $d (f32x4.add (local.get $d) (f32x4.mul (local.get $k) (v128.load offset=48 (local.get $p)))))
        (local.set $p (i32.add (local.get $p) (local.get $step)))
        (br_if $each (i32.lt_u (local.tee $w (i32.add (local.get $w) (i32.const 4))) (local.get $end))))
      (v128.store (local.get $to) (local.get $a))
      (v128.store offset=16 (local.get $to) (local.get $b))
      (v128.store offset=32 (local.get $to) (local.get $c))
      (v128.store offset=48 (local.get $to) (local.get $d))
      (local.set $to (i32.add (local.get $to) (i32.const 64)))
      (local.set $from (i32.add (local.get $from) (i32.const 64)))
      (br_if $sixteen (i32.gt_s (local.tee $count (i32.sub (local.get $count) (i32.const 16))) (i32.const 0)))))
)
