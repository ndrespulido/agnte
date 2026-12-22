import type { Strings } from './en';

/**
 * Spanish.
 *
 * Annotated `: Strings`, which is what makes the compiler useful here: a
 * missing line and a typo'd key are both errors, and a function whose
 * arguments were reordered does not compile either.
 *
 * Voseo and regional vocabulary are avoided where there is a neutral choice —
 * this is one table for every Spanish speaker, and "ordenador" versus
 * "computadora" is the kind of decision that makes half the readers feel the
 * app was written for somebody else.
 */
/** The decimal separator is a comma: 13,8 rather than 13.8. */
const decimal = (n: string): string => n.replace('.', ',');

export const es: Strings = {
  /**
   * The composer's reserved words (§12.3) — what `key:` means a field rather
   * than a property, in this language. English keys are accepted everywhere
   * as a fallback; these are *added* to them. Lowercase, and a word listed
   * here stops being available as a property name in this language.
   */
  composer: {
    keys: {
      from: ['desde', 'de'],
      to: ['hasta'],
      when: ['cuando', 'cuándo', 'fecha'],
      where: ['donde', 'dónde', 'lugar'],
      rating: ['nota', 'valoración', 'valoracion'],
      visibility: ['visibilidad'],
    } as Record<
      'from' | 'to' | 'when' | 'where' | 'rating' | 'visibility',
      readonly string[]
    >,
    visibility: {
      private: ['privado', 'privada'],
      shared: ['compartido', 'compartida'],
      public: ['público', 'pública', 'publico', 'publica'],
    } as Record<'private' | 'shared' | 'public', readonly string[]>,
    /** Whether 05/01/27 is the 5th of January. False would make it May 1st. */
    dayFirst: true as boolean,
  },

  /** The full-screen photo viewer. */
  photos: {
    close: 'Cerrar',
    previous: 'Foto anterior',
    next: 'Foto siguiente',
    open: 'Abrir foto',
    position: (index: number, total: number) => `${index} / ${total}`,
  },

  /** The composer bar and the card that shows what it understood. */
  composerBar: {
    photo: 'Foto',
    library: 'Fototeca',
    camera: 'Hacer una foto o un vídeo',
    files: 'Elegir archivos',
    minimize: 'Minimizar — seguir escribiendo en la barra',
    cannotMinimize:
      'Esto no se puede escribir en la barra tal cual: hay dos puntos en la nota o el lugar, o un detalle con nombre de campo. Cámbialo o guarda desde aquí.',
    attach: 'Adjuntar una foto o un archivo',
    record: 'Grabar una nota de voz',
    stopRecording: 'Detener la grabación',
    recording: 'Grabando…',
    voiceNote: 'Nota de voz',
    file: 'Archivo',
    attachFailed: 'No se pudo adjuntar.',
    remove: 'Quitar',
    noMicrophone: 'El micrófono no está disponible.',
    placeholder: 'Escribe un verso — .etiqueta, clave: valor',
    send: 'Añadir este verso',
    openForm: 'Añadir con el formulario',
    notUnderstood: 'No entendido, se guarda tal cual:',
    newTag: 'nueva',
    understood: 'Lo que agnte entendió',
  },

  /**
   * API failures, by the stable code the server sends (`error.code`).
   *
   * Only codes a person can reach from the screen. Anything not listed falls
   * back to the server's own English sentence — see `serverSaid`.
   */
  errors: {
    'identity.invalid_credentials': 'Ese correo y esa contraseña no coinciden.',
    'identity.email_invalid': 'Eso no parece una dirección de correo.',
    'identity.password_too_short': 'Esa contraseña es demasiado corta.',
    'identity.password_too_long': 'Esa contraseña es demasiado larga.',
    'identity.verification_token_invalid': 'Ese enlace de verificación no es válido.',
    'identity.verification_token_expired':
      'Ese enlace de verificación ha caducado. Regístrate de nuevo para recibir otro.',
    'identity.verification_token_already_used':
      'Ese enlace de verificación ya se usó. Prueba a iniciar sesión.',
    'identity.reset_token_invalid': 'Ese enlace de restablecimiento no es válido.',
    'identity.reset_token_expired':
      'Ese enlace de restablecimiento ha caducado. Pide uno nuevo.',
    'identity.reset_token_already_used':
      'Ese enlace de restablecimiento ya se usó. Pide uno nuevo.',
    'identity.session_revoked': 'Se ha cerrado tu sesión. Inicia sesión de nuevo.',
    'identity.refresh_token_invalid': 'Tu sesión ha terminado. Inicia sesión de nuevo.',
    'identity.registration_closed': 'Agnte no admite cuentas nuevas por el momento.',
    'identity.oauth_email_unverified': 'Google no ha verificado esa dirección de correo.',
    'identity.oauth_exchange_failed':
      'No se pudo completar el inicio de sesión con Google.',
    'identity.oauth_state_invalid':
      'Ese inicio de sesión con Google caducó. Empieza de nuevo.',
    unauthenticated: 'Tu sesión ha terminado. Inicia sesión de nuevo.',
    rate_limited: 'Demasiadas solicitudes. Inténtalo de nuevo en un momento.',
    'verse.stay_invalid':
      'Ese lugar no es válido. Necesita un nombre, un día de inicio y un final que no sea anterior.',
    'verse.stay_not_found': 'Ese lugar ya no existe.',
    'booking.not_configured': 'La lectura de reservas no está activada.',
    'booking.photo_not_found': 'No se encontró esa foto. Añádela de nuevo.',
    'booking.unreadable':
      'No se pudo leer esa foto. Inténtalo de nuevo o rellénalo a mano.',
    'booking.unavailable': 'No se pudo contactar con el lector. Inténtalo en un momento.',
    'booking.daily_limit': 'Ya no quedan lecturas por hoy. Puedes rellenarlo a mano.',
    'verse.empty': 'Escribe algo, o añade una foto, un lugar o una etiqueta.',
    'verse.not_found': 'Ese verso ya no existe.',
    'verse.forbidden': 'No puedes cambiar eso.',
    'verse.version_conflict':
      'Esto se cambió en otro lugar. Recarga e inténtalo de nuevo.',
    'verse.date_invalid': 'Esa fecha no es válida.',
    'verse.event_precision_invalid': 'Esa fecha y esa hora no encajan.',
    'verse.event_range_inverted': 'El final es anterior al inicio.',
    'verse.time_conflict': 'Usa una fecha o tiempo profundo, no ambos.',
    'verse.deep_time_out_of_range':
      'Eso queda más lejos de lo que alcanza la línea de tiempo.',
    'verse.rating_out_of_range': 'La valoración va de 0 a 10.',
    'verse.xp_too_long': 'Esa nota es demasiado larga.',
    'verse.location_invalid': 'Ese lugar no es válido.',
    'verse.property_key_invalid':
      'El nombre de una propiedad puede llevar letras, números y guiones.',
    'verse.property_value_too_long': 'El valor de esa propiedad es demasiado largo.',
    'verse.too_many_properties': 'Son demasiadas propiedades para un verso.',
    'verse.media_not_found': 'Una de esas imágenes ya no está.',
    'verse.visibility_invalid': 'Esa visibilidad no es una de las opciones.',
    'verse.search_query_invalid': 'Esa búsqueda no se puede realizar.',
    'verse.tag_name_invalid':
      'El nombre de una etiqueta puede llevar minúsculas, números y guiones.',
    'verse.tag_already_exists': 'Ya tienes una etiqueta con ese nombre.',
    'verse.tag_not_found': 'Esa etiqueta ya no existe.',
    'verse.tag_shortcut_invalid': 'Ese atajo no es válido.',
    'verse.tag_shortcut_taken': 'Otra etiqueta ya usa ese atajo.',
    'verse.share_invalid': 'Eso no se puede compartir así.',
    'verse.share_not_permitted': 'Solo quien lo creó puede compartirlo.',
    'media.content_type_not_allowed': 'Ese tipo de archivo no se puede añadir.',
    'media.too_large': 'Ese archivo es demasiado grande.',
    'media.not_found': 'Esa imagen ya no está.',
    'media.storage_unavailable':
      'El almacenamiento no responde. Inténtalo de nuevo en un momento.',
    'media.upload_mismatch': 'Esa subida no llegó completa. Inténtalo de nuevo.',
    'notifications.invalid_reminder': 'Ese recordatorio no es válido.',
    'notifications.invalid_recurrence': 'Esa regla de repetición no es válida.',
    'notifications.invalid_quiet_hours':
      'Las horas de silencio necesitan inicio, fin y zona horaria, o ninguno de los tres.',
    'places.unavailable': 'No se pudo contactar con el servicio de lugares.',
    'privacy.export_too_soon':
      'Puedes pedir una copia al día. Inténtalo de nuevo mañana.',
    'privacy.export_expired': 'Esa exportación ya no está disponible.',
    'privacy.no_export': 'No hay ninguna exportación lista para descargar.',
  },

  locale: {
    heading: 'Idioma',
  },

  common: {
    close: 'Cerrar',
    cancel: 'Cancelar',
    save: 'Guardar',
    saving: 'Guardando…',
    delete: 'Eliminar',
    loading: 'Cargando…',
    working: 'Un momento…',
    somethingWentWrong: 'Algo ha salido mal.',
    today: 'Hoy',
    tomorrow: 'Mañana',
    yesterday: 'Ayer',
    noDate: 'Sin fecha',
  },

  signIn: {
    appName: 'Agnte',
    tagline: 'Una línea de tiempo para tu vida.',
    email: 'Correo',
    password: 'Contraseña',
    signIn: 'Entrar',
    createAccount: 'Crear cuenta',
    createAnAccount: 'Crear una cuenta',
    haveAnAccount: 'Ya tengo una cuenta',
    forgotPassword: 'Enviar un enlace para restablecerla',
    checkYourEmail: 'Revisa tu correo',
    emailConfirmed: 'Correo confirmado. Entra para empezar.',
    linkExpired:
      'Ese enlace de confirmación ha caducado. Regístrate otra vez para recibir uno nuevo.',
    linkInvalid:
      'Ese enlace de confirmación no es válido. Comprueba que has copiado la dirección entera.',
    closed: 'Agnte no admite cuentas nuevas por el momento.',
    couldNotFinish: 'No se ha podido completar el inicio de sesión.',
    forgotMyPassword: 'He olvidado mi contraseña',
    or: 'o',
    continueWithGoogle: 'Continuar con Google',
    resetLinkOnItsWay: (email: string) =>
      `Si ${email} tiene una cuenta, el enlace para restablecerla ya va de camino.`,
    linkWaitingAt: (email: string) =>
      `Hay un enlace esperándote en ${email}. La cuenta existirá en cuanto lo abras.`,
    checkSpam:
      'Si no llega en un minuto, mira en spam o correo no deseado — y márcalo como deseado para que el siguiente llegue bien.',
  },

  password: {
    heading: 'Cambiar la contraseña',
    current: 'Contraseña actual',
    next: 'Contraseña nueva',
    changing: 'Cambiando…',
    change: 'Cambiar contraseña',
    failed: 'No se ha podido cambiar.',
    everyDeviceSignedOut:
      'Se cierra la sesión en todos los dispositivos, incluido este. Volverás a entrar con la contraseña nueva.',
    changed: 'Contraseña cambiada',
    noResetLink: 'Sin enlace de restablecimiento',
    setNew: 'Establecer una contraseña nueva',
    setPassword: 'Establecer contraseña',
    signedOutEverywhere:
      'Se ha cerrado la sesión en todos los dispositivos, incluido este. Entra con la contraseña nueva.',
    goToSignIn: 'Ir a iniciar sesión',
    backToSignIn: 'Volver a iniciar sesión',
    needsTheLink:
      'Esta página necesita el enlace del correo. Pide uno nuevo si el enlace es antiguo — caducan.',
  },

  /** Reading flights and hotels off a photo, and what they say about places. */
  booking: {
    read: 'Leer la reserva',
    reading: 'Leyendo…',
    sends:
      'Envía las fotos a Anthropic, en EE. UU., para leerlas. Las conservan hasta 30 días.',
    none: 'No se encontró ningún vuelo ni hotel en esas fotos.',
    check: 'Rellenado a partir de la foto. Revisa las fechas antes de guardar.',
    checkYear:
      'Rellenado a partir de la foto. El año no aparece en ella: revísalo primero.',
    places: 'Tus lugares',
    keep: (place: string) => `Guardar ${place} como lugar`,
    move: (place: string, from: string) => `Poner mi lugar en ${place} desde el ${from}`,
    moveHint: 'Desmárcalo si no te quedas allí.',
  },

  /** Where the person was over time, and the screen that edits it. */
  places: {
    heading: 'Lugares',
    explain:
      'Dónde estabas y cuándo. El último lugar vale hasta que empieza el siguiente.',
    add: 'Añadir un lugar',
    place: 'Lugar',
    from: 'Desde',
    to: 'Hasta',
    endHint: 'Deja el final vacío si sigues allí o aún no lo sabes.',
    unknown: 'Desconocido',
    since: (day: string) => `desde el ${day}`,
    couldNotLoad: 'No se pudieron cargar tus lugares.',
    couldNotSave: 'No se pudo guardar ese lugar.',
    stayHere: 'Me quedo aquí desde este día',
    stayHereHint: 'Si no, el lugar es solo para este verso.',
  },

  menu: {
    label: 'Menú',
    tags: 'Etiquetas',
    places: 'Lugares',
    reminders: 'Recordatorios',
    password: 'Contraseña',
    yourData: 'Tus datos',
    signOut: 'Salir',
  },

  timeline: {
    search: 'Buscar',
    searchPlaceholder: 'Buscar en la línea de tiempo',
    filterPlace: 'Lugar',
    filterFrom: 'Desde',
    filterTo: 'Hasta',
    nothingMatchesFilters: 'Nada coincide con esos filtros.',
    filterPlaceLabel: 'Filtrar por lugar',
    clear: 'Limpiar',
    stopFilteringBy: (tag: string) => `Dejar de filtrar por ${tag}`,
    addAVerse: 'Añadir un verso',
    endOfFuture: 'Hasta aquí llega lo que has escrito.',
    endOfPast: 'Este es el principio.',
    catalogue: 'Antes de tu propio registro',
    offline:
      'No se puede conectar con el servidor. Lo que escribas se guarda aquí y se envía cuando vuelvas.',
    couldNotLoad: 'No se ha podido cargar la línea de tiempo.',
    photoProcessing: 'La foto se está procesando',
    queuedSaving: 'Guardando',
    queuedNotSaved: 'Sin guardar',
    queuedSavingEdit: 'Guardando el cambio',
    queuedEditNotSaved: 'Cambio sin guardar',
    queuedDeleting: 'Eliminando',
    queuedNotDeleted: 'Sin eliminar',
    queuedFailed: 'No ha llegado a enviarse.',
    tryAgain: 'Reintentar',
    discard: 'Descartar',
    empty:
      'Aún no hay nada en la línea de tiempo. Añade el primer verso con el botón de abajo.',
    emptyUnderTag: 'No hay nada con esa etiqueta.',
    emptyUnderTags: (tags: string) => `No hay nada en ${tags}.`,
    nothingMatches: (text: string) => `Nada coincide con «${text}».`,
    nothingMatchesUnder: (tags: string, text: string) =>
      `Nada en ${tags} coincide con «${text}».`,
    andJoin: ' y ',
  },

  verse: {
    editHeading: 'Editar este verso',
    addHeading: 'Añadir un verso',
    whatHappened: 'Qué ha pasado',
    xpPlaceholder: 'Opcional — un verso puede ser solo una etiqueta.',
    when: 'Cuándo',
    starts: 'Empieza',
    ends: 'Termina',
    startTime: 'Hora de inicio, opcional',
    endTime: 'Hora de fin',
    endNeedsTime: 'Añade una hora de fin, o borra la hora de inicio.',
    timeNeedsDate: 'Una hora necesita una fecha.',
    rating: 'Valoración',
    ratingPlaceholder: '0–10',
    visibility: 'Visibilidad',
    inheritFromTags: 'Heredar de las etiquetas',
    private: 'Privado',
    shared: 'Compartido',
    public: 'Público',
    photos: 'Fotos',
    removePhoto: 'Quitar esta foto',
    photoFailed: 'Ha fallado',
    addPhotos: 'Añadir fotos',
    addAnother: 'Añadir otra',
    tags: 'Etiquetas',
    newTagsPlaceholder: 'o nuevas: .barcelona, .restaurante',
    newTag: 'Etiqueta nueva',
    uploading: 'Subiendo…',
    where: 'Dónde',
    wherePlaceholder: 'Opcional',
    details: 'Detalles',
    detailNamePlaceholder: 'p. ej. asiento',
    detailName: 'Nombre del detalle',
    detailValuePlaceholder: 'p. ej. 14A',
    detailValue: 'Valor del detalle',
    label: 'Verso',
    stillProcessing: 'Procesando…',
    photoUnprocessable: 'No se ha podido procesar esta foto.',
    ratingRange: 'La valoración es un número del 0 al 10.',
    couldNotSave: 'No se ha podido guardar.',
    couldNotLoadTags: 'No se han podido cargar tus etiquetas.',
    couldNotAddImage: 'No se ha podido añadir esa imagen.',
    couldNotOpen: 'No se ha podido abrir ese verso.',
    add: 'Añadir',
    addADetail: 'Añadir un detalle',
    removeDetail: (name: string) => `Quitar ${name}`,
    thisDetail: 'este detalle',
    couldNotDelete: 'No se ha podido eliminar.',
    fromItsTags: ' (de sus etiquetas)',
    deleteForGood: 'Eliminar definitivamente',
    edit: 'Editar',
    visibilityPrivate: 'privado',
    visibilityShared: 'compartido',
    visibilityPublic: 'público',
  },

  tags: {
    heading: 'Etiquetas',
    couldNotLoad: 'No se han podido cargar las etiquetas.',
    none: 'Todavía no hay etiquetas. Añade una a un verso y aparecerá aquí.',
  },

  dashboard: {
    heading: 'Panel',
    verses: 'Versos',
    undated: 'Sin fecha',
    deepTime: 'Tiempo profundo',
    photos: 'Fotos',
    properties: 'Propiedades',
    alsoTagged: 'También etiquetado',
    forTag: (tag: string) => `Panel de ${tag}`,
    span: 'Periodo',
    ratingHeading: 'Valoración',
    average: (value: number) => `media ${value}`,
    ratedOf: (rated: number, total: number) => `${rated} de ${total} valorados`,
    mediaAcross: (photos: number, verses: number) => `${photos} en ${verses}`,
    fromOf: (numeric: number, total: number) => `de ${numeric} de ${total}`,
    across: (total: number) => `en ${total}`,
    on: (total: number) => `en ${total}`,
    truncated:
      'Esta etiqueta tiene más de lo que un panel abarca. Las cifras de abajo cubren solo las entradas más recientes.',
    couldNotOpen: 'No se ha podido abrir ese panel.',
  },

  reminders: {
    heading: 'Recordatorios',
    none: 'Nada programado.',
    titlePlaceholder: 'Tomar la pastilla',
    tags: 'Etiquetas',
    reminderTag: '.reminder',
    newTagsPlaceholder: 'o nuevas: .barcelona, .vuelo',
    schedule: 'Programar',
    quietHours: 'Horas de silencio',
    pickADateAndTime: 'Elige una fecha y una hora.',
    pickTwoTimes: 'Elige dos horas.',
    couldNotSave: 'No se ha podido guardar.',
    couldNotLoad: 'No se han podido cargar los recordatorios.',
    couldNotChangeNotifications: 'No se han podido cambiar las notificaciones.',
    onThisDevice: 'Los recordatorios aparecen como notificaciones en este dispositivo.',
    byEmail: 'Los recordatorios llegan por correo. Las notificaciones son más rápidas.',
    justAMoment: 'Un momento…',
    turnOff: 'Desactivar',
    turnOn: 'Activar',
    sendTest: 'Enviar una notificación de prueba',
    testSending: 'Enviando…',
    testArrived: 'Enviada. Debería aparecer en este dispositivo en unos segundos.',
    testNoSubscription:
      'Todavía no hay ningún navegador suscrito en esta cuenta. Activa primero las notificaciones.',
    pushNotConfigured:
      'Las notificaciones push están desactivadas en este servidor, así que los recordatorios llegan por correo.',
    testFailed: (reason: string) => `No ha llegado: ${reason}`,
    testGone:
      'La suscripción de este navegador había caducado, así que se ha eliminado. Desactiva y vuelve a activar las notificaciones.',
    everyDay: 'Cada día',
    everyWeekday: 'Cada día laborable',
    everyWeek: 'Cada semana',
    everyMonth: 'Cada mes',
    everyYear: 'Cada año',
    once: 'Una vez',
    reminderLabel: 'Recordatorio',
    when: 'Cuándo',
    repeats: 'Se repite',
    landsAsAVerse:
      'Aparece en la línea de tiempo como un verso, con la etiqueta .reminder. Añade más para archivarlo con el resto del viaje.',
    from: 'Desde',
    to: 'Hasta',
    quietWindowNote: (zone: string) =>
      `${zone}. Un recordatorio que caiga dentro de esta franja espera a que termine en lugar de descartarse.`,
    setQuietHours: 'Establecer horas de silencio',
    notificationsUnsupported:
      'Este navegador no puede mostrar notificaciones aquí, así que los recordatorios llegan por correo. En un iPhone, añade Agnte a la pantalla de inicio primero.',
    notificationsBlocked:
      'Las notificaciones están bloqueadas para este sitio, así que los recordatorios llegan por correo. Solo puedes deshacerlo en los ajustes de sitio de tu navegador.',
  },

  yourData: {
    heading: 'Tus datos',
    copyHeading: 'Una copia de todo',
    checking: 'Comprobando…',
    noneYet: 'Todavía no has pedido ninguna.',
    lastAsked: (at: string) => `Pedida el ${at} — `,
    askForACopy: 'Pedir una copia',
    download: 'Descargar',
    building:
      'Se está preparando. Suele tardar un momento; la página no se actualiza sola, así que vuelve y ábrela de nuevo.',
    couldNotAsk: 'No se ha podido pedir una copia.',
    couldNotDownload: 'No se ha podido descargar.',
    couldNotRead: 'No se ha podido leer el estado.',
    importHeading: 'Volver a cargar una copia',
    importNote:
      'Un archivo agnte.export.v1 — tuyo o de alguien que lo haya compartido. Cargar el mismo archivo dos veces no cambia nada, así que puedes corregir lo rechazado y volver a intentarlo.',
    chooseAFile: 'Elegir un archivo',
    readingIt: 'Leyéndolo…',
    refused: 'Rechazado:',
    importedSummary: (tags: string, verses: string) =>
      `Se han añadido ${tags} y ${verses}.`,
    alreadyHere: (rows: string, count: number) =>
      `${rows} ${count === 1 ? 'ya estaba' : 'ya estaban'} aquí.`,
    erasedDone: 'Listo. Tus versos, etiquetas, fotos y recordatorios han desaparecido',
    erasedPurged: (parts: string) => `${parts} de la app purgadas`,
    erasedFailed: (n: number) =>
      `, ${n} no han podido y se reintentarán antes de eliminar la cuenta`,
    notJson: 'Ese archivo no es JSON.',
    couldNotImport: 'No se ha podido importar.',
    deleteHeading: 'Eliminar esta cuenta',
    deleteWarning: (graceDays: number) =>
      `Esto elimina tus versos, etiquetas, fotos y recordatorios ahora, no dentro de ${graceDays} días.`,
    deleteNoUndo: (graceDays: number) =>
      ` No hay forma de deshacerlo desde la app. Solo el registro de la cuenta espera ${graceDays} días antes de eliminarse también.`,
    deleteKeepFirst:
      'Si quieres conservar algo, pide una copia arriba y descárgala primero.',
    deleteEverything: 'Eliminarlo todo',
    keepMyAccount: 'Conservar mi cuenta',
    couldNotDelete: 'No se ha podido eliminar la cuenta.',
    erasedRecordRemoved: (graceDays: number) =>
      `El registro de la cuenta se elimina al cabo de ${graceDays} días.`,
  },

  email: {
    openInAgnte: 'Ábrelo en Agnte:',
    reminderFooter:
      'Programaste este recordatorio en Agnte. Puedes cambiarlo o cancelarlo desde la pantalla de Recordatorios.',
  },

  count: {
    verses: (n: number) => (n === 1 ? '1 verso' : `${n} versos`),
    tags: (n: number) => (n === 1 ? '1 etiqueta' : `${n} etiquetas`),
    photos: (n: number) => (n === 1 ? '1 foto' : `${n} fotos`),
    parts: (n: number) => (n === 1 ? '1 parte' : `${n} partes`),
    rows: (n: number) => (n === 1 ? '1 fila' : `${n} filas`),
  },

  dates: {
    months: [
      'enero',
      'febrero',
      'marzo',
      'abril',
      'mayo',
      'junio',
      'julio',
      'agosto',
      'septiembre',
      'octubre',
      'noviembre',
      'diciembre',
    ],
    days: ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'],
    // "lunes, 3 de marzo" — the comma and the "de" are both required, and
    // neither exists in the English arrangement.
    dayMonth: (day: string, date: number, month: string) => `${day}, ${date} de ${month}`,
    dayMonthYear: (day: string, date: number, month: string, year: number) =>
      `${day}, ${date} de ${month} de ${year}`,
    dateMonthYear: (date: number, month: string, year: number) =>
      `${date} de ${month} de ${year}`,
  },

  deepTime: {
    // "mil millones", not "billón" — a Spanish billón is 10^12, so the
    // English cognate is the one wrong answer available.
    //
    // The decimal separator is a comma, like French. "millón" takes the
    // singular at exactly 1.
    billionYears: (n: string) => `${decimal(n)} mil millones de años`,
    millionYears: (n: string) =>
      `${decimal(n)} ${Math.abs(Number(n)) === 1 ? 'millón' : 'millones'} de años`,
    thousandYears: (n: string) => `${decimal(n)} mil años`,
    years: (n: number) => `${n} años`,
    lessThanAYear: 'menos de un año',
    ago: (span: string) => `hace ${span}`,
    ahead: (span: string) => `dentro de ${span}`,
  },
};
