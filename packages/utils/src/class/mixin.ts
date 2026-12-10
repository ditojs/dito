// `mixinsMap` is a weak-map that links classes to the mixin functions that
// produced them.
const mixinsMap = new WeakMap<object, Function>()

/**
 * Creates a mixin decorator that applies a mixin function to a class.
 * Prevents duplicate application of the same mixin in the inheritance chain.
 *
 * @param mixinFunction Function that takes a class and returns a mixed class.
 * @returns Decorator function that applies the mixin to a target class.
 */
export function mixin<T extends new (...args: any[]) => any>(
  mixinFunction: (targetClass: T) => T
): (targetClass: T) => T {
  return function (targetClass) {
    // Prevent multiple application of the same mixins in nested inheritance
    // through keeping track of what was already applied in weak-maps:
    if (targetClass && !hasMixin(targetClass, mixinFunction)) {
      const mixinClass = mixinFunction(targetClass)
      mixinsMap.set(mixinClass, mixinFunction)
      return mixinClass
    }
    return targetClass
  }
}

function hasMixin(targetClass: object, mixinFunction: Function) {
  // Walk up the inheritance chain and check on every level if this mixin was
  // already applied.
  let currentClass: object | null = targetClass
  while (currentClass) {
    if (mixinsMap.get(currentClass) === mixinFunction) {
      return true
    }
    currentClass = Object.getPrototypeOf(currentClass)
  }
  return false
}
