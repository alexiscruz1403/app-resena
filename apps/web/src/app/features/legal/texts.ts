import { CONTACT_EMAIL } from '../../shared/contact';

/** A paragraph, or a list of short points. */
export interface LegalText {
  title: string;
  summary: string;
  sections: { heading: string; content: (string | string[])[] }[];
}

/*
 * They only describe what the app does today. A change that people must accept again also changes
 * TERMS_VERSION.
 */
export const UPDATED =
  'Versión 3, del 30 de diciembre de 2026. Suma los totales de actividad que ve la administración, y la descarga y el borrado desde tu cuenta.';

export const TERMS: LegalText = {
  title: 'Términos de uso',
  summary:
    'En pocas palabras: tratá bien a los demás, no publiques lo que no es tuyo y lo que subís sigue siendo tuyo.',
  sections: [
    {
      heading: 'Qué es esta app',
      content: [
        'Es un espacio sobre música para un grupo chico: un administrador y hasta cinco invitados. Permite puntuar y reseñar música, seguir a otras personas, y comentar sus reseñas. No es comercial y no tiene publicidad.',
        'Se ofrece como está. Puede fallar o dejar de funcionar. Si se cierra, avisamos antes para que descargues tus datos.',
      ],
    },
    {
      heading: 'Tu cuenta',
      content: [
        'Para tener una cuenta hay que tener al menos 18 años. No te pedimos la fecha de nacimiento: alcanza con que lo declares al aceptar.',
        'La cuenta es de una sola persona. Cuidá tu contraseña y cambiala si creés que alguien más la conoce.',
        'Podés eliminarla cuando quieras, desde Cuenta.',
      ],
    },
    {
      heading: 'Normas de convivencia',
      content: [
        'Valen para tus reseñas, tus comentarios, tu nombre, tu usuario, tu foto y tu descripción:',
        [
          'Criticá la música, no a las personas. No agredas a nadie ni publiques sus datos personales.',
          'No te hagas pasar por otra persona.',
          'No copies letras completas, reseñas ni fotos de otros.',
          'No publiques spam.',
        ],
      ],
    },
    {
      heading: 'Lo que subís',
      content: [
        'Tu foto y lo que escribís, como tus reseñas y tus comentarios, son tuyos. Nos autorizás a guardarlos y a mostrarlos dentro de la app, según la privacidad que elijas. Esa autorización termina cuando los borrás.',
        'Tus puntajes cuentan en el promedio general de la app, sin tu nombre, también con el perfil privado.',
      ],
    },
    {
      heading: 'Denuncias y contenido oculto',
      content: [
        'Podés denunciar una reseña, un comentario o un perfil. La administración puede ocultar lo que no cumpla estas normas. Si oculta algo tuyo, la app te muestra qué fue y por qué. Lo seguís viendo solo vos, y podés corregirlo o borrarlo.',
        `Hay una sola persona a cargo de la administración, y también recibe las denuncias sobre lo que publica. También podés escribir a ${CONTACT_EMAIL}.`,
        'También podés bloquear a otra persona. Ninguna de las dos ve lo que publica la otra.',
      ],
    },
    {
      heading: 'Reclamos',
      content: [
        `Si ves algo que no cumple estas normas o que te afecta, aunque no tengas cuenta, escribí a ${CONTACT_EMAIL}. Podemos quitar ese contenido y te explicamos por qué. Al mismo email podés pedir que se revise una decisión.`,
        'Hay un solo administrador, así que también recibe los reclamos sobre sí mismo.',
      ],
    },
    {
      heading: 'Spotify y las demás fuentes',
      content: [
        'La app no está afiliada a Spotify, MusicBrainz ni ListenBrainz.',
        'Spotify no da ninguna garantía sobre su contenido ni responde por esta app: la responsabilidad es de la app. No se puede modificar su contenido, crear obras derivadas de él, ni descompilar o aplicar ingeniería inversa a su servicio. Spotify es tercero beneficiario de estos términos y puede exigir que se cumplan.',
      ],
    },
    {
      heading: 'Cambios',
      content: [
        'Si estos términos cambian de forma importante, te pedimos que los aceptes de nuevo antes de seguir usando la app.',
      ],
    },
  ],
};

export const PRIVACY: LegalText = {
  title: 'Política de privacidad',
  summary:
    'En pocas palabras: guardamos lo necesario para que la app funcione, no lo vendemos y podés descargarlo o borrarlo desde tu cuenta.',
  sections: [
    {
      heading: 'Quién es responsable',
      content: [
        `Jesus Ramon Alexis Cruz. Podés escribir a ${CONTACT_EMAIL} por cualquier tema sobre tus datos.`,
      ],
    },
    {
      heading: 'Qué guardamos',
      content: [
        [
          'Tu nombre, tu usuario, tu email, tu foto y tu descripción. A la foto le quitamos los datos ocultos, como el lugar donde se sacó.',
          'Tus puntajes, tus reseñas, tus comentarios y tus “me gusta”.',
          'La música que te recomendamos, que sale de tus puntajes.',
          'A quién seguís, quién te sigue, las solicitudes pendientes y a quién bloqueaste.',
          'Las denuncias que hacés, con tu usuario, y lo que decide la administración.',
          'Tus últimas 8 búsquedas. Podés borrarlas desde Buscar.',
          'Cuándo creaste la cuenta y qué versión de estos textos aceptaste.',
          'Un código que sale de tu dirección IP, por un minuto, para limitar cuántos pedidos acepta la app.',
        ],
        'El nombre no tiene que ser el completo. La contraseña se guarda de forma que nadie puede leerla.',
      ],
    },
    {
      heading: 'Para qué lo usamos',
      content: [
        'Para que la app funcione y para cuidar la convivencia. No armamos perfiles de publicidad.',
        'También para que la administración vea cuánto se usa la app: cuántas reseñas, comentarios y personas activas hubo, cómo se reparten los puntajes y los géneros, y qué discos se reseñaron más. Son totales, sin nombres, y no se usan tus búsquedas. Como el grupo es chico, un total puede delatar a alguien.',
      ],
    },
    {
      heading: 'Quién ve tus datos',
      content: [
        'Tu perfil empieza privado: los demás usuarios ven tu foto, tu nombre y tu usuario, y solo los seguidores que aceptás ven el resto. Si lo hacés público, lo ven todos los usuarios de la app.',
        'Un comentario o un “me gusta” lo ve cualquiera que pueda ver esa reseña, aunque tu perfil sea privado.',
        'Con el perfil público, quien tenga su enlace ve tu foto, tu nombre y tu usuario sin tener cuenta. Las apps de mensajes también, para armar la vista previa, y pueden conservarla.',
        'Tus puntajes cuentan en el promedio general, sin tu nombre. Con pocas reseñas, el promedio puede delatar el tuyo.',
        'La lista de personas que bloqueaste la ves solo vos, y no les avisamos. Las denuncias las lee solo la administración. Como el grupo es chico, un bloqueo o una denuncia se pueden deducir.',
        'Nadie más ve tus búsquedas ni tu email en la app. Quien la administra tiene acceso a la base de datos para mantenerla.',
      ],
    },
    {
      heading: 'Con quién se comparten',
      content: [
        'El servidor está en Estados Unidos, así que tus datos se guardan allá. Al crear la cuenta aceptás esa transferencia.',
        'Los emails para confirmar tu cuenta y los de tu contraseña los envía Resend, una empresa de Estados Unidos. Recibe tu dirección y guarda cada email durante 30 días, aunque elimines tu cuenta antes. No mandamos novedades ni publicidad.',
        'Las copias de respaldo se guardan cifradas en Cloudflare, dentro de la Unión Europea.',
        'Spotify recibe tu dirección IP cuando se muestra una portada o tocás el reproductor. No le mandamos tu nombre, tu email ni tus puntajes.',
        'Las portadas de los discos que guardás las pide nuestro servidor a Cover Art Archive, de Internet Archive, que no recibe ningún dato tuyo.',
        'Para recomendarte música, nuestro servidor consulta a ListenBrainz y a MusicBrainz por los artistas que te gustan, sin decirles quién sos.',
        'No vendemos tus datos ni usamos servicios de publicidad o seguimiento.',
      ],
    },
    {
      heading: 'Cuánto tiempo los guardamos',
      content: [
        'Hasta que los borres o elimines tu cuenta. En las copias de respaldo desaparecen a los 30 días. Un registro sin confirmar se borra a las 24 horas.',
        'Al eliminar tu cuenta se borran tu perfil, tu foto, tus puntajes, tus reseñas, tus comentarios, tus seguimientos y todo lo demás que es tuyo. Las denuncias que hiciste quedan sin decir que fueron tuyas. Queda un código interno de la cuenta, sin tu nombre ni tu email, para volver a borrarla si se restaura una copia de respaldo, y el registro de lo que decidió la administración, que solo guarda códigos.',
        'Una denuncia resuelta y el registro de lo que hace la administración se borran al año. Si el contenido sigue oculto, su denuncia se conserva para poder revisar la decisión.',
      ],
    },
    {
      heading: 'Qué queda en tu dispositivo',
      content: [
        'Usamos una cookie para mantener tu sesión y, mientras confirmás tu email, otra para reconocer tu registro. No hay cookies de seguimiento nuestras.',
        'Para que la app funcione sin conexión, el navegador guarda en este dispositivo:',
        [
          'Los archivos de la app.',
          'Los datos de tu cuenta que se muestran, como tu nombre y tu email. Nunca tu contraseña.',
          'Los cambios que todavía no se enviaron.',
          'Los discos que elegís guardar, con su portada, tus puntajes y las reseñas que podés ver.',
          'Las últimas reseñas de tu feed, tu perfil, los perfiles que seguís y tus últimas búsquedas.',
          'Si ya te ofrecimos instalar la app.',
        ],
        'Si dejás de poder ver algo de otra persona, por ejemplo porque te bloqueó, su copia se borra la próxima vez que la app se abra con conexión.',
        'Al cerrar sesión se borra todo eso, salvo los archivos de la app y el aviso de instalación. Si tu sesión se cierra desde otro dispositivo, se borran las descargas y quedan solo tu usuario y los cambios sin enviar, hasta que vuelvas a entrar. Cualquiera que use este dispositivo con tu sesión abierta puede ver lo guardado.',
      ],
    },
    {
      heading: 'Tus derechos',
      content: [
        'Desde Editar perfil podés corregir tu nombre, tu foto y tu descripción. Desde Cuenta podés descargar una copia de tus datos y eliminar la cuenta.',
        `Para corregir otra cosa, o si no podés entrar, escribí a ${CONTACT_EMAIL} desde el email de tu cuenta. Respondemos un pedido de acceso en 10 días corridos, y una corrección o un borrado en 5 días hábiles.`,
        'Si no estás conforme con la respuesta, podés reclamar ante la Agencia de Acceso a la Información Pública, que controla la Ley 25.326 en Argentina.',
      ],
    },
  ],
};
