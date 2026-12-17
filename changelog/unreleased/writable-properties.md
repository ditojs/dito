### Behaviour changes

- **objection:** The default handlers `post` and `patch :id` leave out hidden
  properties from the body, also in the related records of graphs, where
  clients could set them before. A `hash` in the body is left out instead of
  answered with 400, and so is the id in `patch :id`, where a changed one
  answered 404.
