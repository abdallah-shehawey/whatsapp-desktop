'use strict';

const spanish = {
  'Open {{title}}': 'Abrir {{title}}',
  'Minimize to Tray': 'Minimizar a la bandeja',
  'Open / Minimize to Tray': 'Abrir / Minimizar a la bandeja',
  'Settings…': 'Ajustes…',
  'Fonts…': 'Fuentes…',
  'About {{title}}': 'Acerca de {{title}}',
  'About {{title}} — {{version}} is out': 'Acerca de {{title}} — disponible la versión {{version}}',
  'Quit': 'Salir',
  '{{title}} — unread messages': '{{title}} — mensajes sin leer',
  '{{title}} — unseen reactions': '{{title}} — reacciones sin ver',
  /* A reaction banner: the name in front of it is the person who reacted, and
     the message reacted to follows the colon (issue #31). */
  'reacted {{emoji}} to: {{about}}': 'reaccionó con {{emoji}} a tu mensaje: {{about}}',
  'reacted {{emoji}} to your message': 'reaccionó con {{emoji}} a tu mensaje',
  '{{emoji}} Reaction': 'Reacción {{emoji}}',
  /* What a banner calls the kind of thing that came: the labels in
     src/wording.js, without their glyphs. In the words WhatsApp's own
     notifications use on a Spanish page, wherever it has one. */
  'New message': 'Mensaje nuevo',
  'Photo': 'Foto',
  'Video': 'Video',
  'Video note': 'Nota de video',
  'GIF': 'GIF',
  'Audio': 'Audio',
  'Voice message': 'Mensaje de voz',
  'Sticker': 'Sticker',
  'Document': 'Documento',
  'Album': 'Álbum',
  'Location': 'Ubicación',
  'Live location': 'Ubicación en tiempo real',
  'Contact': 'Contacto',
  'Contacts': 'Contactos',
  'Poll': 'Encuesta',
  'Group invite': 'Invitación a grupo',
  'Payment': 'Pago',
  'Order': 'Pedido',
  'Product': 'Producto',
  'List': 'Lista',
  'Deleted message': 'Mensaje eliminado',
  'Missed voice call': 'Llamada perdida',
  'Missed video call': 'Videollamada perdida',
  'Missed call': 'Llamada perdida',
  'Incoming voice call': 'Llamada entrante',
  'Incoming video call': 'Videollamada entrante',
  'Incoming call': 'Llamada entrante',
  'Mentioned you:': 'Te mencionaron:',
  'Replied to you:': 'Te respondieron:',
  'Mentioned you privately in their story': 'Te mencionó en privado en su estado',
  /* The right-click menu over the message box, a link and a picture. */
  'No spelling suggestions': 'Sin sugerencias de ortografía',
  'Add to dictionary': 'Añadir al diccionario',
  'Undo': 'Deshacer',
  'Redo': 'Rehacer',
  'Cut': 'Cortar',
  'Copy': 'Copiar',
  'Paste': 'Pegar',
  'Paste and Match Style': 'Pegar sin formato',
  'Delete': 'Eliminar',
  'Select All': 'Seleccionar todo',
  'Open link in browser': 'Abrir enlace en el navegador',
  'Copy link': 'Copiar enlace',
  'Copy image': 'Copiar imagen',
  'Inspect': 'Inspeccionar',
  /* The two keys, as the desktop's own dialog lists them. */
  'Show {{title}}, or put it away': 'Mostrar u ocultar {{title}}',
  'Mute or unmute the microphone in a call': 'Silenciar o activar el micrófono en una llamada',
  "WhatsApp Settings": "Ajustes de WhatsApp",
  "WhatsApp Fonts": "Fuentes de WhatsApp",
  "About WhatsApp": "Acerca de WhatsApp",
  "About": "Acerca de",
  "Close": "Cerrar",
  "Theme": "Tema",
  "System": "Sistema",
  "Dark": "Oscuro",
  "Light": "Claro",
  "Change": "Cambiar",
  "Choose a theme": "Elige un tema",
  "Modes": "Modos",
  "Palettes": "Paletas",
  "Light or dark, following the desktop": "Claro u oscuro, según el escritorio",
  "WhatsApp’s dark colours": "Los colores oscuros de WhatsApp",
  "WhatsApp’s light colours": "Los colores claros de WhatsApp",
  "A colour palette for the chats": "Una paleta de colores para los chats",
  "Follow the Desktop Accent": "Usar el color de acento del escritorio",
  "Take the accent from pywal or Hyprland, if either has written one": "Usa el color de acento de pywal o Hyprland si está disponible",
  "Chat List": "Lista de chats",
  "Chats as Cards": "Chats como tarjetas",
  "Raise each chat off the panel instead of running it the full width": "Muestra cada chat en una tarjeta separada dentro del panel",
  "Startup & Tray": "Inicio y bandeja",
  "Start at Login": "Iniciar al entrar en el sistema",
  "Launch WhatsApp automatically in the background at startup": "Abre WhatsApp automáticamente en segundo plano al iniciar sesión",
  "Close to Tray": "Cerrar a la bandeja",
  "Closing the window leaves WhatsApp running in the tray": "Al cerrar la ventana, WhatsApp sigue en ejecución en la bandeja",
  "Minimizing the window hides it to the tray": "Al minimizar, la ventana se oculta en la bandeja",
  "Remember Window Size": "Recordar el tamaño de la ventana",
  "Open the way it was left, maximized or at its size, even after a shutdown. Off for a tiling window manager, or a config kept in git": "Reabre la ventana maximizada o con su tamaño anterior, incluso tras apagar el equipo. Desactívalo si usas un gestor de ventanas en mosaico o guardas la configuración en Git.",
  "Privacy & Lock": "Privacidad y bloqueo",
  "Blur the Conversation": "Difuminar la conversación",
  "Ctrl+Alt+P covers messages and media against a glance over your shoulder": "Pulsa Ctrl+Alt+P para ocultar mensajes y archivos multimedia de miradas ajenas",
  "Blur When Unfocused": "Difuminar al perder el foco",
  "Cover it automatically whenever the window is not the one in front": "Difumina la conversación cuando la ventana deja de estar en primer plano",
  "Reveal on Hover": "Mostrar al pasar el puntero",
  "While it is covered, the line under the pointer stays readable": "Permite leer la línea bajo el puntero aunque la conversación esté difuminada",
  "Blur Names and Pictures": "Difuminar nombres e imágenes",
  "Take the chat list and the header with it, not just the messages": "Difumina también la lista de chats y el encabezado",
  "Passcode": "Código de bloqueo",
  "Cover the window until a passcode is typed. Banners stop carrying the message too. The session on disk is not encrypted.": "Oculta la ventana hasta que introduzcas el código. Las notificaciones también ocultan el contenido de los mensajes. Los datos de sesión en disco se guardan sin cifrar.",
  "Lock Now": "Bloquear ahora",
  "Set": "Configurar",
  "Remove": "Quitar",
  "Advanced": "Opciones avanzadas",
  "Custom Stylesheet": "Hoja de estilos personalizada",
  "Read custom.css into the page, over everything else. Saving it redraws.": "Aplica custom.css por encima de los demás estilos. Los cambios se aplican al guardar el archivo.",
  "Edit": "Editar",
  "Cached Pictures": "Imágenes en caché",
  "Pictures and stickers WhatsApp has drawn. Clearing keeps you logged in.": "Imágenes y stickers almacenados por WhatsApp. Puedes borrarlos sin cerrar sesión.",
  "Clear": "Borrar",
  "Draw Through XWayland": "Usar XWayland",
  "For a compositor where a screen share comes out black. Needs a restart.": "Úsalo si al compartir pantalla se ve en negro. Requiere reiniciar la aplicación.",
  "Hardware Acceleration": "Aceleración por hardware",
  "Off draws in software, for a driver the GPU override hangs. Needs a restart.": "Desactívala para dibujar por software si el controlador gráfico bloquea la aplicación. Requiere reiniciar.",
  "Media Keys": "Teclas multimedia",
  "Put a card on the desktop while a voice note plays, so the headset button reaches it": "Muestra un control multimedia al reproducir notas de voz para que puedas usar el botón de los auriculares",
  "Global Shortcuts": "Atajos globales",
  "Show the window or mute a call from any program": "Muestra la ventana o silencia una llamada desde cualquier programa",
  "Show the window or mute a call from any program: {{keys}}": "Muestra la ventana o silencia una llamada desde cualquier programa: {{keys}}",
  "Show the window or mute a call from any program. Your desktop asks you to confirm the keys.": "Muestra la ventana o silencia una llamada desde cualquier programa. El escritorio te pedirá que confirmes las teclas.",
  "Your desktop did not give the keys": "El escritorio no asignó las teclas",
  "Your desktop does not offer global shortcuts, so these work in some windows only: {{keys}}": "El escritorio no ofrece atajos globales, así que estos solo funcionan en algunas ventanas: {{keys}}",
  "Spelling": "Ortografía",
  "Check Spelling": "Revisar ortografía",
  "Underline misspelt words in the message box. Right-click one for suggestions.": "Subraya las faltas al escribir. Haz clic derecho sobre una palabra para ver sugerencias.",
  "Languages": "Idiomas",
  "Ctrl-click to check in more than one": "Mantén pulsada Ctrl y haz clic para elegir varios idiomas",
  "Notifications & Sounds": "Notificaciones y sonidos",
  "Desktop Notifications": "Notificaciones de escritorio",
  "Show notification banners with sender picture and message": "Muestra una notificación con la foto del remitente y el mensaje",
  "Notification Sound": "Sonido de notificación",
  "Play tone when a new message arrives": "Reproduce un sonido al recibir un mensaje",
  "Outgoing Message Tone": "Sonido de mensaje enviado",
  "Play sound when you send a message": "Reproduce un sonido al enviar un mensaje",
  "Display": "Pantalla",
  "Zoom Level": "Nivel de zoom",
  "Interface scaling (Ctrl + / - / 0)": "Escala de la interfaz (Ctrl + / - / 0)",
  "Changes apply immediately and save to ~/.config/whatsapp-desktop/": "Los cambios se aplican al instante y se guardan en ~/.config/whatsapp-desktop/",
  "No dictionary here for {{languages}}, so it is not checked": "No se revisará la ortografía en los idiomas sin diccionario: {{languages}}",
  "{{size}} of pictures and stickers. Clearing keeps you logged in.": "{{size}} de imágenes y stickers. Puedes borrarlos sin cerrar sesión.",
  "Clearing…": "Borrando…",
  "Cleared.": "Se ha borrado la caché.",
  "Could not clear it.": "No se pudo borrar la caché.",
  "Current passcode": "Código actual",
  "New passcode, four or more": "Nuevo código de al menos cuatro caracteres",
  "That did not work": "No se pudo cambiar el código.",
  "Passcode must be at least 4 characters long": "El código debe tener al menos cuatro caracteres.",
  "Incorrect passcode": "Código incorrecto.",
  /* The lock itself: src/lock.html. */
  "WhatsApp Locked": "WhatsApp bloqueado",
  "Enter passcode to unlock": "Escribe el código para desbloquear",
  "Unlock": "Desbloquear",
  "Unlock failed": "No se pudo desbloquear.",
  "Remove the current passcode first": "Quita primero el código actual.",
  "Too many failed attempts. Try again in {{seconds}}s.": "Demasiados intentos fallidos. Inténtalo de nuevo en {{seconds}} s.",
  "Fonts": "Fuentes",
  "Latin & English": "Alfabeto latino",
  "Use the System Font": "Usar la fuente del sistema",
  "Draw Latin in the desktop's own font. Turn it off to choose one": "Muestra el alfabeto latino con la fuente del escritorio. Desactívalo para elegir otra.",
  "Font": "Fuente",
  "The family for Latin letters, digits and punctuation": "Familia tipográfica para letras latinas, cifras y signos de puntuación",
  "Size": "Tamaño",
  "As a percentage of the size this font is drawn at": "Porcentaje respecto al tamaño habitual de esta fuente",
  "Style": "Estilo",
  "Draw Latin words in this font's bold or italic face": "Muestra las palabras en alfabeto latino en negrita o cursiva",
  "Draw Arabic words in this font's bold or italic face": "Muestra las palabras en árabe en negrita o cursiva",
  "Bold": "Negrita",
  "Italic": "Cursiva",
  "Preview": "Vista previa",
  "This is the font your WhatsApp will be drawn in": "Así se verá el texto de WhatsApp con esta fuente",
  "Arabic": "Árabe",
  "Draw Arabic in whatever the system draws it in. Turn it off to choose one": "Muestra el árabe con la fuente del sistema. Desactívalo para elegir otra.",
  "The family for Arabic letters, even in the middle of an English line": "Familia tipográfica para las letras árabes, incluso dentro de texto en alfabeto latino",
  "Arabic on its own — bigger or smaller than the Latin beside it": "Ajusta el tamaño del árabe por separado del alfabeto latino",
  "The page has changed already. A restart applies it to the rest of the client.": "El cambio ya se aplicó a la página. Reinicia para aplicarlo al resto de la aplicación.",
  "Restart now": "Reiniciar ahora",
  "This client cannot list the fonts installed. Restart WhatsApp and open this window again.": "No se pudieron listar las fuentes instaladas. Reinicia WhatsApp y vuelve a abrir esta ventana.",
  "System ({{family}})": "Sistema ({{family}})",
  "System default": "Predeterminada del sistema",
  "{{family}} (not installed)": "{{family}} (sin instalar)",
  "{{family}} has no bold face": "{{family}} no tiene variante en negrita",
  "{{family}} has no italic face": "{{family}} no tiene variante en cursiva",
  "{{family}} has no bold and no italic face": "{{family}} no tiene variantes en negrita ni en cursiva",
  "Version …": "Versión …",
  "WhatsApp for Linux — the web client in a desktop window of its own.": "WhatsApp para Linux, el cliente web en su propia ventana de escritorio.",
  "Updates": "Actualizaciones",
  "Check whether a newer version has been released.": "Comprueba si hay una versión más reciente.",
  "Check": "Comprobar",
  "Website": "Sitio web",
  "Downloads and install instructions": "Descargas e instrucciones de instalación",
  "Source code": "Código fuente",
  "GPL-3.0 on GitHub": "GPL-3.0 en GitHub",
  "Checking…": "Comprobando…",
  "Retry": "Reintentar",
  "Version {{version}} is available": "La versión {{version}} está disponible",
  "The site has the install command for your distribution.": "En el sitio web encontrarás las instrucciones de instalación para tu distribución.",
  "Get it": "Obtener",
  "Up to date": "Al día",
  "Version {{version}} is the latest release.": "La versión {{version}} es la más reciente.",
  "Version {{version}}": "Versión {{version}}",
  "GitHub is rate-limiting this address; try again in a while": "GitHub ha limitado las consultas desde esta dirección. Inténtalo más tarde.",
  "GitHub answered {{status}}": "GitHub respondió con el código {{status}}.",
  "GitHub sent something this could not read": "No se pudo interpretar la respuesta de GitHub.",
  "the latest release has no version on it": "La última publicación no indica el número de versión.",
  "GitHub did not answer in time": "GitHub no respondió a tiempo.",
  "the connection was lost before GitHub had answered": "Se perdió la conexión antes de que GitHub respondiera.",
  "no connection to the internet": "No hay conexión a Internet.",
  "Could not check for updates.": "No se pudo comprobar si hay actualizaciones.",
  "{{title}} Settings": "Ajustes de {{title}}",
  "{{title}} Fonts": "Fuentes de {{title}}",
  "Add Account": "Añadir cuenta",
  "Remove Account…": "Quitar cuenta…",
  "New Account": "Cuenta nueva",
  "Remove {{name}}?": "¿Quitar {{name}}?",
  "This computer is signed out of it, and it leaves the linked devices on the phone. Nothing is deleted from the phone.": "Se cerrará la sesión en este ordenador y dejará de aparecer en los dispositivos vinculados del teléfono. No se borra nada del teléfono.",
  "Cancel": "Cancelar",
  "{{name}} is already here": "{{name}} ya está abierta aquí",
  "The account just linked was open already, so the second copy has been signed out again.": "La cuenta que acabas de vincular ya estaba abierta, así que se ha cerrado la sesión de la copia.",
  "{{name}} could not be signed out from here": "No se pudo cerrar la sesión de {{name}} desde aquí",
  "It is gone from this computer. If the phone still lists this computer under Linked devices, remove it there.": "Se ha quitado de este ordenador. Si el teléfono aún muestra este ordenador en Dispositivos vinculados, quítalo desde allí.",
  "This WhatsApp link ({{verb}}) cannot be opened here yet.": "Este enlace de WhatsApp ({{verb}}) todavía no se puede abrir aquí.",
  "New": "Nuevo",
  "Add more than one account": "Añade más de una cuenta",
  "Keep your work and personal accounts side by side. Press + in the rail, scan the code with the other phone, and switch between them with a click. Messages reach you from every account.": "Ten tus cuentas del trabajo y personales una al lado de la otra. Pulsa + en la barra lateral, escanea el código con el otro teléfono y cambia entre ellas con un clic. Los mensajes te llegan de todas las cuentas.",
  "Press +": "Pulsa +",
  "Scan the code": "Escanea el código",
  "Switch with a click": "Cambia con un clic",
  "Add an account": "Añadir una cuenta",
  "Got it": "Entendido",
};

/* Every language with a table, by its code. English is not one: it is what the
   client is written in. tools/test-i18n.js checks that every string a window
   or the tray asks for is in each table, with the same {{placeholders}} as the
   English. */
const translations = Object.freeze({ es: spanish });

/* The language of a locale, however it is spelt: es, es-MX, es_ES.UTF-8, es@euro. */
const languageOf = (locale = '') => String(locale).toLowerCase().split(/[-_.@]/)[0];

const supportedLanguage = (locale = '') =>
  Object.hasOwn(translations, languageOf(locale)) ? languageOf(locale) : 'en';

/*
 * Which of the desktop's languages to speak, from the list it gives in order of
 * preference: app.getPreferredSystemLanguages(), which already reads LANGUAGE,
 * LC_ALL, LC_MESSAGES and LANG the way gettext does. The first entry that is
 * English or has a table here wins, not the first entry: LANGUAGE=ar:es means
 * Arabic, or Spanish if there is no Arabic, and there is none here. English
 * counts because the client is written in it, and someone who puts it ahead of
 * Spanish means it.
 */
const pickLocale = (preferred = []) =>
  preferred.find(locale => languageOf(locale) === 'en' || Object.hasOwn(translations, languageOf(locale))) || 'en';

const createTranslator = locale => {
  const table = translations[supportedLanguage(locale)] || {};
  return (message, values = {}) => {
    const template = Object.hasOwn(table, message) ? table[message] : message;
    return template.replace(/\{\{(\w+)\}\}/g, (token, key) => values[key] ?? token);
  };
};

/*
 * The words of a reaction banner, in the desktop's language (issue #31). The
 * page knows who reacted, with what, and to which message; this says it. The
 * name goes in front of the line elsewhere (bidi.did), with a space and no
 * colon, so every template starts with the verb: "Mega reacted 😂 to: hola",
 * "Mega reaccionó con 😂 a tu mensaje: hola". `redacted` is the line used when
 * banners hide message text, so it leaves the message out.
 */
const reactionWords = (locale, emoji, about = '') => {
  const t = createTranslator(locale);
  const what = String(emoji || '').trim();
  const message = String(about || '').trim();
  return {
    text: message ? t('reacted {{emoji}} to: {{about}}', { emoji: what, about: message })
                  : t('reacted {{emoji}} to your message', { emoji: what }),
    redacted: t('{{emoji}} Reaction', { emoji: what }),
  };
};

/*
 * The kind of thing that arrived, as src/wording.js writes it, with its word in
 * the desktop's language: a glyph, the word, and for a voice note its length
 * -- "🎤 Voice message (0:41)" is "🎤 Mensaje de voz (0:41)". A word with no
 * translation here is left as it is.
 */
const markWords = (locale, mark) => {
  const [, glyph, word, length = ''] = /^([^\p{L}]*)(.*?)(\s*\([\d:]+\))?$/su.exec(String(mark || ''));
  return glyph + createTranslator(locale)(word) + length;
};

module.exports = { createTranslator, pickLocale, supportedLanguage, translations, reactionWords, markWords };
