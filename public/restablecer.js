// ============================================================
// Configuración de Supabase (URL y ANON KEY de tu proyecto)
// ============================================================
const SUPABASE_URL = 'https://owfqbcmpznbuifzhstoe.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im93ZnFiY21wem5idWlmemhzdG9lIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU2Nzg3NjYsImV4cCI6MjA5MTI1NDc2Nn0.L_ltSbYU3jfk5d_fBHG8TbSZFlGzW0BlEW0UNKinBmo';

// =================== UTILIDADES =============================
function showMessage(text, isError = true) {
    const msgDiv = document.getElementById('message');
    msgDiv.textContent = text;
    msgDiv.className = 'message';
    if (!isError) msgDiv.classList.add('success');
}

function setLoading(loading) {
    const btn = document.getElementById('resetBtn');
    if (loading) {
        btn.disabled = true;
        btn.innerHTML = '<span class="loader"></span> Procesando...';
    } else {
        btn.disabled = false;
        btn.innerHTML = 'Cambiar contraseña';
    }
}

// =================== OBTENER TOKEN =========================
// Supabase envía el token en el fragmento: #access_token=xxx&type=recovery
const hash = window.location.hash.substring(1);
const params = new URLSearchParams(hash);
let accessToken = params.get('access_token');
const type = params.get('type');

// Fallback: si viene como query string (menos común)
if (!accessToken) {
    const urlParams = new URLSearchParams(window.location.search);
    accessToken = urlParams.get('access_token');
}

const finalToken = accessToken;

// =================== VALIDACIÓN INICIAL ====================
if (!finalToken) {
    showMessage('❌ Enlace inválido o expirado. Solicita un nuevo restablecimiento desde la aplicación.', true);
    document.getElementById('resetBtn').disabled = true;
} else if (type !== 'recovery') {
    showMessage('⚠️ Este enlace no es para restablecer contraseña. Verifica e intenta de nuevo.', true);
    document.getElementById('resetBtn').disabled = true;
}

// =================== EVENTO DEL BOTÓN ======================
document.getElementById('resetBtn').addEventListener('click', async () => {
    const newPassword = document.getElementById('newPassword').value;
    const confirmPassword = document.getElementById('confirmPassword').value;
    const messageDiv = document.getElementById('message');

    // Validaciones locales
    if (!newPassword || !confirmPassword) {
        showMessage('Ambos campos son obligatorios.', true);
        return;
    }
    if (newPassword !== confirmPassword) {
        showMessage('Las contraseñas no coinciden.', true);
        return;
    }
    if (newPassword.length < 8) {
        showMessage('La contraseña debe tener al menos 8 caracteres.', true);
        return;
    }

    setLoading(true);
    try {
        const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'apikey': SUPABASE_ANON_KEY,
                'Authorization': `Bearer ${finalToken}`
            },
            body: JSON.stringify({ password: newPassword })
        });

        if (response.ok) {
            showMessage('✅ ¡Contraseña actualizada correctamente! Ya puedes iniciar sesión en la app.', false);
            document.getElementById('resetBtn').disabled = true;
            // Opcional: redirigir después de 3 segundos
            setTimeout(() => {
                window.location.href = 'https://backend-asistencia-nhny.onrender.com/';  // o a la página que quieras
            }, 3000);
        } else {
            const errorData = await response.json();
            let errorMsg = errorData?.msg || errorData?.message || 'No se pudo cambiar la contraseña.';
            if (response.status === 401) errorMsg = 'El enlace ha expirado o ya fue utilizado. Solicita un nuevo restablecimiento.';
            showMessage(`❌ Error: ${errorMsg}`, true);
        }
    } catch (err) {
        console.error('Error de red:', err);
        showMessage('⚠️ Error de conexión. Verifica tu internet e intenta de nuevo.', true);
    } finally {
        setLoading(false);
    }
});
