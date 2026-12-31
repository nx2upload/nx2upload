// Starts Node inside the app, and sends what it prints to Android's log.
#include <android/log.h>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <jni.h>
#include <string>
#include <thread>
#include <unistd.h>
#include <vector>
#include "node.h"

static void follow(int in) {
    std::string line;
    char b[1024];
    for (ssize_t n; (n = read(in, b, sizeof b)) > 0;)
        for (ssize_t i = 0; i < n; i++) {
            if (b[i] != '\n') { line += b[i]; continue; }
            __android_log_write(ANDROID_LOG_INFO, "nx2upload", line.c_str());
            line.clear();
        }
}
extern "C" JNIEXPORT jint JNICALL Java_io_github_nx2upload_Core_run(JNIEnv *env, jclass, jobjectArray list) {
    int p[2];
    if (!pipe(p)) {
        setvbuf(stdout, nullptr, _IOLBF, 0);
        dup2(p[1], STDOUT_FILENO);
        dup2(p[1], STDERR_FILENO);
        std::thread(follow, p[0]).detach();
        atexit([] { fflush(stdout); usleep(300000); }); // its last words reach the log
    }
    // Node wants its arguments in one piece of memory.
    std::string all;
    std::vector<size_t> at;
    for (jsize i = 0, n = env->GetArrayLength(list); i < n; i++) {
        auto s = static_cast<jstring>(env->GetObjectArrayElement(list, i));
        const char *c = env->GetStringUTFChars(s, nullptr);
        at.push_back(all.size());
        all.append(c, strlen(c) + 1);
        env->ReleaseStringUTFChars(s, c);
    }
    std::vector<char *> args;
    for (size_t x : at) args.push_back(&all[x]);
    const int count = static_cast<int>(args.size());
    args.push_back(nullptr);
    return node::Start(count, args.data());
}
