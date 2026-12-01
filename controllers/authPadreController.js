const { supabase, supabaseAdmin } = require('../config/supabase');
const { CLAVE_MINIMA, CEDULA_RE } = require('../utils/validacion');
const { exigirPadre } = require('../services/accesoService');

// ============================================
// REGISTRO DE PADRE
// ============================================
const registrarPadre = async (req, res) => {

  try {
    const {
      email,
      password,
      nombre,
      apellido,
      telefono,
      cedula_hijo,
      institucion_id: institucionPedida
    } = req.body;

    // ── Validaciones básicas ──────────────────────────────────
    if (!email || !password || !nombre || !apellido) {
      return res.status(400).json({ error: 'Todos los campos son requeridos' });
    }

    if (password.length < CLAVE_MINIMA) {
      return res.status(400).json({ error: `La contraseña debe tener al menos ${CLAVE_MINIMA} caracteres` });
    }
    if (cedula_hijo && !CEDULA_RE.test(cedula_hijo)) {
      return res.status(400).json({ error: 'La cédula del estudiante no es válida' });
    }

    // ── 1. Verificar supabaseAdmin antes de continuar ─────────
    if (!supabaseAdmin) {
      console.error('❌ supabaseAdmin no disponible — revisa SUPABASE_SERVICE_ROLE_KEY en .env');
      return res.status(500).json({ error: 'Error de configuración del servidor' });
    }

    // ── 2. Verificar si el email ya está registrado ───────────
    const { data: existingUser, error: emailCheckError } = await supabase
      .from('usuarios')
      .select('email')
      .eq('email', email)
      .maybeSingle();

    if (emailCheckError) {
      console.error('❌ Error verificando email:', emailCheckError.message);
      return res.status(500).json({ error: 'Error al verificar el correo' });
    }

    if (existingUser) {
      return res.status(400).json({ error: 'Este correo ya está registrado' });
    }

    // ── 3. Verificar estudiante (si se proporcionó cédula) ────
    let estudianteData = null;
    if (cedula_hijo) {
      const { data: estudiante, error: errEst } = await supabase
        .from('estudiantes')
        .select('cedula, nombre, apellido, grado, seccion, carrera, institucion_id')
        .eq('cedula', cedula_hijo)
        .eq('archivado', false)
        .maybeSingle();

      if (errEst) {
        console.error('❌ Error buscando estudiante:', errEst.message);
        return res.status(500).json({ error: 'Error al buscar el estudiante' });
      }

      if (!estudiante) {
        return res.status(404).json({ error: 'No se encontró un estudiante con esa cédula' });
      }

      // El padre solo puede registrarse en el colegio de su hijo
      if (institucionPedida && estudiante.institucion_id !== institucionPedida) {
        return res.status(404).json({ error: 'No se encontró un estudiante con esa cédula' });
      }
      estudianteData = estudiante;
    }

    const institucion_id = estudianteData?.institucion_id || institucionPedida || null;

    // ── 4. Crear usuario en Supabase Auth ─────────────────────
    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { nombre, apellido, rol: 'padre' }
    });

    if (authError) {
      console.error('❌ Error Auth:', authError.message);
      // Mensaje amigable para email duplicado en Auth
      if (authError.message.includes('already been registered') || authError.message.includes('already registered')) {
        return res.status(400).json({ error: 'Este correo ya está registrado' });
      }
      return res.status(400).json({ error: authError.message });
    }

    if (!authData?.user) {
      console.error('❌ Auth no retornó usuario');
      return res.status(400).json({ error: 'Error al crear el usuario' });
    }

    const userId = authData.user.id;

    // ── 5. Insertar en tabla usuarios ─────────────────────────
    const { data: usuarioDB, error: userError } = await supabase
      .from('usuarios')
      .insert({
        id: userId,
        email,
        nombre,
        apellido,
        telefono: telefono || null,
        rol: 'padre',
        password_hash: 'supabase_auth',
        institucion_id: institucion_id
      })
      .select()
      .single();

    if (userError) {
      console.error('❌ Error insertando en usuarios:', userError.message);
      // Rollback: eliminar usuario de Auth
      await supabaseAdmin.auth.admin.deleteUser(userId);
      return res.status(500).json({ error: 'Error al guardar el usuario: ' });
    }

    // ── 6. Insertar en tabla padres ───────────────────────────
    const { data: padreData, error: padreError } = await supabase
      .from('padres')
      .insert({
        user_id: usuarioDB.id,
        cedula: `PAD-${Date.now()}`,
        telefono_adicional: telefono || null,
        institucion_id: institucion_id
      })
      .select()
      .single();

    if (padreError) {
      console.error('❌ Error insertando en padres:', padreError.message);
      // Rollback
      await supabase.from('usuarios').delete().eq('id', userId);
      await supabaseAdmin.auth.admin.deleteUser(userId);
      return res.status(500).json({ error: 'Error al crear el perfil de padre' });
    }

    // ── 7. Vincular estudiante (si aplica) ────────────────────
    let estudianteVinculado = false;
    if (cedula_hijo && estudianteData && padreData) {
      const { error: vinculacionError } = await supabase
        .from('padre_estudiante')
        .insert({
          padre_id: padreData.id,
          estudiante_cedula: cedula_hijo,
          institucion_id: institucion_id
        });

      if (vinculacionError) {
        // No es crítico, el padre quedó creado
        console.warn('⚠️ Error en vinculación (no crítico):', vinculacionError.message);
      } else {
        estudianteVinculado = true;
      }
    }

    return res.status(201).json({
      success: true,
      message: 'Registro exitoso. Ya puedes iniciar sesión.',
      user: {
        id: usuarioDB.id,
        email,
        nombre,
        apellido,
        rol: 'padre'
      },
      estudianteVinculado
    });

  } catch (error) {
    console.error(`❌ ERROR INESPERADO:`, error.message);
    console.error(error.stack);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ============================================
// VINCULAR ESTUDIANTE EXISTENTE
// ============================================
const vincularEstudiante = async (req, res) => {
  try {
    const { cedula_hijo } = req.body;
    const userId = req.user.id; // id de usuarios

    if (!cedula_hijo) {
      return res.status(400).json({ error: 'La cédula del estudiante es requerida' });
    }

    // Buscar el id real en tabla padres usando user_id
    const { data: padreRow, error: padreErr } = await supabase
      .from('padres')
      .select('id')
      .eq('user_id', userId)
      .maybeSingle();

    if (padreErr || !padreRow) {
      console.error('Perfil de padre no encontrado para user_id:', userId);
      return res.status(404).json({ error: 'Perfil de padre no encontrado' });
    }

    const padreId = padreRow.id; // id real de tabla padres

    const { data: estudiante, error: errEst } = await supabase
      .from('estudiantes')
      .select('cedula, nombre, apellido, institucion_id')
      .eq('cedula', cedula_hijo)
      .maybeSingle();

    if (errEst || !estudiante) {
      return res.status(404).json({ error: 'No se encontró un estudiante con esa cédula' });
    }

    const { data: vinculacionExistente } = await supabase
      .from('padre_estudiante')
      .select('id')
      .eq('padre_id', padreId)
      .eq('estudiante_cedula', cedula_hijo)
      .maybeSingle();

    if (vinculacionExistente) {
      return res.status(400).json({ error: 'Este estudiante ya está vinculado a tu cuenta' });
    }

    const { error: vinculacionError } = await supabase
      .from('padre_estudiante')
      .insert({
        padre_id: padreId,
        estudiante_cedula: cedula_hijo,
        institucion_id: estudiante.institucion_id
      });

    if (vinculacionError) {
      console.error('Error vinculando estudiante:', vinculacionError.message);
      return res.status(500).json({ error: 'Error al vincular estudiante: ' + vinculacionError.message });
    }

    return res.json({
      success: true,
      message: 'Estudiante vinculado exitosamente',
      estudiante: {
        cedula: estudiante.cedula,
        nombre: estudiante.nombre,
        apellido: estudiante.apellido
      }
    });

  } catch (error) {
    console.error('Error en vincularEstudiante:', error);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ============================================
// BUSCAR ESTUDIANTE PARA VINCULAR
// ============================================
const buscarEstudianteParaVincular = async (req, res) => {
  try {
    const { cedula } = req.query;
    const institucion_id = req.user?.institucion_id;

    if (!cedula) {
      return res.status(400).json({ error: 'La cédula es requerida' });
    }

    let query = supabase
      .from('estudiantes')
      .select('cedula, nombre, apellido, grado, seccion, carrera')
      .eq('cedula', cedula);

    if (institucion_id) {
      query = query.eq('institucion_id', institucion_id);
    }

    const { data: estudiante, error } = await query.maybeSingle();

    if (error || !estudiante) {
      return res.status(404).json({ error: 'Estudiante no encontrado' });
    }

    return res.json(estudiante);

  } catch (error) {
    console.error('Error en buscarEstudianteParaVincular:', error);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

// ============================================
// OBTENER MIS ESTUDIANTES VINCULADOS
// ============================================
const misEstudiantesVinculados = async (req, res) => {
  try {
    const { id: padreId } = await exigirPadre(req.user.id);

    const { data, error } = await supabase
      .from('padre_estudiante')
      .select(`
        estudiante_cedula,
        estudiantes:estudiante_cedula (
          cedula, nombre, apellido, grado, seccion, carrera, foto_url
        )
      `)
      .eq('padre_id', padreId);

    if (error) {
      console.error('Error obteniendo estudiantes vinculados:', error.message);
      throw error;
    }

    const hijos = (data || []).map(item => ({
      cedula: item.estudiantes?.cedula,
      nombre: item.estudiantes?.nombre,
      apellido: item.estudiantes?.apellido,
      grado: item.estudiantes?.grado,
      seccion: item.estudiantes?.seccion,
      carrera: item.estudiantes?.carrera || 'General'
    }));

    return res.json(hijos);

  } catch (error) {
    console.error('Error en misEstudiantesVinculados:', error);
    return res.status(500).json({ error: 'Error interno del servidor' });
  }
};

module.exports = {
  registrarPadre,
  vincularEstudiante,
  buscarEstudianteParaVincular,
  misEstudiantesVinculados
};
