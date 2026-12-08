export class Engine {
  get ptr() {
    return 0;
  }
  create_entity(a, b) {
    return a + b;
  }
}

export class JsEntityId {}

export function gwen_abi_fingerprint() {
  return 1;
}
