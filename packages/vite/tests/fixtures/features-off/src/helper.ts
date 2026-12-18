/** A navigator seen as a plain parameter: the scan of `gwen:features` follows no value into it. */
export function goTo(navigator: { push(scene: string): Promise<unknown> }, scene: string) {
  return navigator.push(scene);
}
