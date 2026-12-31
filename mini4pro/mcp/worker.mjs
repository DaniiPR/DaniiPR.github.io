// El conector por internet (remote.mjs) en Cloudflare Workers. La configuración está en wrangler.jsonc, en la
// raíz del repositorio. Todo lo que necesita estado va a un solo Durable Object, que además tiene tiempo de
// procesador de sobra: estimar todas las misiones pasa de los 10 ms de un Worker gratis.
import { DurableObject } from "cloudflare:workers";
import { createRemote, publicResponse } from "./remote.mjs";

export class Conector extends DurableObject {
  constructor(state, env) {
    super(state, env);
    this.handle = createRemote({ storage: state.storage });
  }

  fetch(request) {
    return this.handle(request);
  }
}

export default {
  fetch(request, env) {
    return publicResponse(request) ?? env.CONECTOR.get(env.CONECTOR.idFromName("unico")).fetch(request);
  },
};
