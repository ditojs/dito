// `mixinsMap` is a weak-map that links classes to the mixin decorators that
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
  const decorator = function (targetClass: T) {
    // Prevent multiple application of the same mixins in nested inheritance
    // through keeping track of what was already applied in weak-maps:
    if (targetClass && !hasMixin(targetClass, decorator)) {
      const mixinClass = mixinFunction(targetClass)
      mixinsMap.set(mixinClass, decorator)
      return mixinClass
    }
    return targetClass
  }
  return decorator
}

/**
 * Checks whether a class or any of its base classes was created by a mixin.
 *
 * @param targetClass The class to check.
 * @param mixinDecorator The decorator that `mixin()` returned.
 */
export function hasMixin(targetClass: object, mixinDecorator: Function) {
  // Walk up the inheritance chain and check on every level if this mixin was
  // already applied.
  let currentClass: object | null = targetClass
  while (currentClass) {
    if (mixinsMap.get(currentClass) === mixinDecorator) {
      return true
    }
    currentClass = Object.getPrototypeOf(currentClass)
  }
  return false
}
