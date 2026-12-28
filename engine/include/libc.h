// The small part of the C library that the vendored code uses. Files and folders go to the host
// (src/core/sdplan.ts), which answers from a model of the SD card and logs every change.
#pragma once
#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef long long time_t;
typedef struct File FILE;
typedef struct Dir DIR;
struct dirent { char d_name[256]; };
struct stat { int st_mode; long long st_size; };
#define S_ISREG(m) ((m) == 1)
#define S_ISDIR(m) ((m) == 2)
#define EEXIST 17
#define EIO 5
#define ENOENT 2
#define SEEK_SET 0
extern int errno;

void *malloc(size_t n); void *calloc(size_t n, size_t m); void *realloc(void *p, size_t n); void free(void *p);
int abs(int v); int atoi(const char *s); long long strtoll(const char *s, char **end, int base); unsigned long long strtoull(const char *s, char **end, int base);
void qsort(void *base, size_t n, size_t size, int (*cmp)(const void *, const void *));
void *bsearch(const void *key, const void *base, size_t n, size_t size, int (*cmp)(const void *, const void *));

void *memcpy(void *d, const void *s, size_t n); void *memmove(void *d, const void *s, size_t n); void *memset(void *d, int c, size_t n);
int memcmp(const void *a, const void *b, size_t n); void *memchr(const void *s, int c, size_t n);
size_t strlen(const char *s); int strcmp(const char *a, const char *b); int strncmp(const char *a, const char *b, size_t n);
int strcasecmp(const char *a, const char *b); int strncasecmp(const char *a, const char *b, size_t n);
char *strchr(const char *s, int c); char *strrchr(const char *s, int c); char *strstr(const char *a, const char *b);
char *strdup(const char *s); char *strtok(char *s, const char *sep); char *strerror(int e);

int isalnum(int c); int isalpha(int c); int isdigit(int c); int isspace(int c); int isxdigit(int c); int isupper(int c); int islower(int c); int ispunct(int c); int isprint(int c);
int tolower(int c); int toupper(int c);

FILE *fopen(const char *path, const char *mode); int fclose(FILE *f); size_t fread(void *p, size_t size, size_t n, FILE *f); size_t fwrite(const void *p, size_t size, size_t n, FILE *f);
int ferror(FILE *f); int fflush(FILE *f);
int fprintf(FILE *f, const char *fmt, ...) __attribute__((format(printf, 2, 3)));
int snprintf(char *out, size_t n, const char *fmt, ...) __attribute__((format(printf, 3, 4)));
int vsnprintf(char *out, size_t n, const char *fmt, va_list ap);
int remove(const char *path); int rename(const char *from, const char *to);
int mkdir(const char *path, int mode); int rmdir(const char *path); int stat(const char *path, struct stat *st); int unlink(const char *path);
DIR *opendir(const char *path); struct dirent *readdir(DIR *d); int closedir(DIR *d);
time_t time(time_t *t);
