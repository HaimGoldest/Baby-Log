export const environment = {
  production: false,
  useFirebaseEmulators: true,

  firebaseConfig: {
    apiKey: 'AIzaSyBpR7-Vrb4x-Z-jIyJnmi3WVXC3Xf_6iWA',
    authDomain: 'baby-log-management.firebaseapp.com',
    projectId: 'baby-log-management',
    storageBucket: 'baby-log-management.appspot.com',
    messagingSenderId: '588172152694',
    appId: '1:588172152694:web:29a4c0c9589cbb7f453457',
    measurementId: 'G-SKVTBYQBWM',
  },

  // Public half of the project's Web Push key pair (Cloud Messaging > Web
  // configuration). Public by design, like the config above.
  vapidKey:
    'BBJy6MOvHEhfTN0iYG6fInQugxtSAqgGLIFDzyQNTqP2JF2L6lBeLAzGaZNEan6KXMuc_npomko93rlF_RGZ3wc',
};
