### New

- **objection:** Models name their shapes in `static shapes`, and wherever a
  shape of the model is expected, its name works too: `find('listed')`,
  `find: 'listed'` of controllers, actions and `createUsers()`, and
  `with: { author: 'choose' }` for a shape of the related model. A shape that
  is a function is called each time it is used. Their type is `ModelShapes`.
