// Supabase devuelve máximo 1000 filas por consulta: se pagina para no perder registros.
// "construir" debe crear una consulta nueva cada vez y llevar un .order() estable.
async function traerTodo(construir) {
  const PAGINA = 1000;
  const todo = [];
  for (let desde = 0; ; desde += PAGINA) {
    const { data, error } = await construir().range(desde, desde + PAGINA - 1);
    if (error) throw error;
    todo.push(...data);
    if (data.length < PAGINA) return todo;
  }
}

const lotes = (arr, n = 150) => {
  const r = [];
  for (let i = 0; i < arr.length; i += n) r.push(arr.slice(i, i + n));
  return r;
};

module.exports = { traerTodo, lotes };
