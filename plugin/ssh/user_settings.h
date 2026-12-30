/* From sshd-switch2 (GPL-3.0-or-later), without wolfSSH's own SFTP and file access. */
/* wolfCrypt + wolfSSH build settings for the Switch 2 (libounce, newlib). */
#ifndef SSHD_USER_SETTINGS_H
#define SSHD_USER_SETTINGS_H

#ifndef NX2_TLS
/* The helper has wolfCrypt only: SSH needs no TLS. */
#define WOLFCRYPT_ONLY
#define NO_ASN_TIME                /* no certificates, so no clock checks */
#else
/* nx2upload Companion asks GitHub for updates (app/https.c): a TLS client that checks certificates. */
#define WOLFSSL_TLS13
#define HAVE_TLS_EXTENSIONS
#define HAVE_SUPPORTED_CURVES
#define HAVE_EXTENDED_MASTER
#define HAVE_SNI
#define HAVE_HKDF
#define WC_RSA_PSS
#define HAVE_ECC384
#define HAVE_FFDHE_2048
#define NO_WOLFSSL_SERVER
#define NO_SESSION_CACHE
#define WOLFSSL_USER_IO
#define NO_WRITEV
#endif
#define WOLFSSL_WOLFSSH
#define NO_WOLFSSL_DIR
#define WOLFSSL_NO_ASM             /* ponytail: plain C crypto; WOLFSSL_ARMASM if SFTP throughput matters */
#define WOLFSSL_IGNORE_FILE_WARN
#define WOLFSSL_SMALL_STACK        /* big-number temporaries on the heap: we run on the game's stack */
#define WOLFSSH_SMALL_STACK

/* Entropy: kernel-seeded CSPRNG from libnx/libounce (randomGet). */
#include <stdint.h>
int nx2d_rand_seed(unsigned char* out, unsigned int sz);
#define CUSTOM_RAND_GENERATE_SEED nx2d_rand_seed
#define HAVE_HASHDRBG

/* Math */
#define WOLFSSL_SP_MATH_ALL
#define SP_INT_BITS 4096
#define TFM_TIMING_RESISTANT
#define ECC_TIMING_RESISTANT
#define WC_RSA_BLINDING

/* Host key generation (ECDSA P-256) */
#define HAVE_ECC
#define WOLFSSL_KEY_GEN

/* Client keys and key exchange */
#define HAVE_CURVE25519
#define HAVE_ED25519
#define HAVE_ED25519_SIGN
#define HAVE_ED25519_VERIFY
#define HAVE_ED25519_KEY_IMPORT
#define HAVE_ED25519_KEY_EXPORT
#define WOLFSSL_ED25519_STREAMING_VERIFY

/* Ciphers, hashes */
#define HAVE_AESGCM
#define WOLFSSL_AES_COUNTER
#define WOLFSSL_AES_DIRECT
#define WOLFSSL_SHA384
#define WOLFSSL_SHA512
#define WOLFSSL_BASE64_ENCODE

/* Not needed */
#define NO_DSA
#define NO_RC4
#define NO_MD4
#define NO_MD5
#define NO_DES3
#define NO_PSK
#define NO_OLD_TLS
#define NO_PWDBASED

/* wolfSSH */
#define WOLFSSH_TERM               /* accept pty-req, so `ssh host` gets the shell */
#define NO_TERMIOS
#define NO_FILESYSTEM               /* all file access is in plugin/source */
#define WOLFSSH_NO_AGENT
#define DEFAULT_WINDOW_SZ (128 * 1024)

#endif
