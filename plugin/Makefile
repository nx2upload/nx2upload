# make        builds nx2upload.nso (needs devkitPro and the ounce devkit: see README.md)
# The same command builds nx2upload.nro, the app that opens on the console (app/).
# make host   builds build/nx2d-host, the same server for a computer, with sanitizers
.PHONY: all host clean kaicheat
.DEFAULT_GOAL := all
TARGET := nx2upload
HOST_SRC := $(wildcard source/*.c)
HEADERS := $(wildcard source/*.h ssh/*.h) VERSION
# The commit tells test builds of one version apart.
# On GitHub git refuses the folder inside the container, so its own variable comes first.
BUILD_ID := $(shell echo "$${GITHUB_SHA:-$$(git rev-parse HEAD 2>/dev/null)}" | cut -c1-7)
VERSION_FLAG := -DNX2D_VERSION='"$(shell cat VERSION)"' -DNX2D_BUILD='"$(BUILD_ID)"'
# A build from a version tag is a release: Companion shows no commit beside its version then.
ifeq ($(GITHUB_REF_TYPE),tag)
VERSION_FLAG += -DNX2D_RELEASE
endif
# SSH: wolfSSL and wolfSSH, unchanged (vendor/, brought there by scripts/latest.mjs).
# misc.c, evp*.c and asn_*.c are included by other files.
WOLF_SRC := $(filter-out %/misc.c %/evp.c %/evp_pk.c ../vendor/wolfssl/wolfcrypt/src/asn_%.c,$(wildcard ../vendor/wolfssl/wolfcrypt/src/*.c ../vendor/wolfssh/src/*.c))
WOLF_FLAGS := -DWOLFSSL_USER_SETTINGS -Issh -I../vendor/wolfssl -I../vendor/wolfssh
wolf = $(patsubst ../vendor/%.c,build/$(1)/%.o,$(WOLF_SRC))
# TLS for the app only: wolfSSL's client. ssl.c takes in the other files of that folder.
TLS_SRC := $(patsubst %,../vendor/wolfssl/src/%.c,ssl internal tls tls13 keys wolfio)
TLS_FLAGS := $(WOLF_FLAGS) -DNX2_TLS
tls = $(patsubst ../vendor/%.c,build/$(1)/%.o,$(filter ../vendor/wolfssl/%,$(WOLF_SRC)) $(TLS_SRC))

# SW2Transfer's server (fast/sw2.h), compiled unchanged. The sizes are those of its own plugin. The
# views of firmware, NAND and game cards are left out.
SW2 := ../vendor/sw2transfer
SW2_IS := $(shell cat $(SW2)/VERSION)
SW2_OBJ := net http ftp ops auth zipstream vfs sysfs sw2
SW2_FLAGS = -std=gnu++17 -D_GNU_SOURCE -Wall -DSW2_PLUGIN -DSW2_CHUNK=1048576 -DSW2_NBUF=2 -DSW2_POOL_MAX=8 -DSW2_MAX_CONNECTIONS=12 -DSW2_MAX_TRANSFERS=8 \
	-DSW2_VERSION='"$(SW2_IS)"' -DAPP_VERSION='"$(SW2_IS)"' -DSW2_DIR='"$(SW2)"' $(VERSION_FLAG) -I$(SW2)/source -Ibuild -I../vendor/libkaihen/include
SW2_NAMES = $(if $(filter vfs sysfs,$*),-Dvfs=vfs_sd) $(if $(filter net,$*),-include fast/log.h)
build/vfs_sd.h: $(SW2)/source/vfs.h
	@mkdir -p build
	sed 's/^namespace vfs {/namespace vfs_sd {/' $< > $@
	grep -q 'namespace vfs_sd {' $@
SW2_DEPS = build/vfs_sd.h fast/sw2.cpp $(wildcard fast/*.h $(SW2)/source/*) $(HEADERS)

ifneq ($(filter host clean,$(MAKECMDGOALS)),)
host: build/nx2d-host build/nx2app-host
SAN := -O1 -g -fsanitize=address,undefined -fno-sanitize-recover -Wno-format-truncation
build/nx2d-host: $(HOST_SRC) $(HEADERS) $(call wolf,host) $(SW2_OBJ:%=build/host/sw2/%.o)
	cc -std=gnu11 -Wall -Wextra -Werror $(SAN) $(VERSION_FLAG) $(WOLF_FLAGS) $(HOST_SRC) $(call wolf,host) $(SW2_OBJ:%=build/host/sw2/%.o) -lstdc++ -lpthread -lm -o $@
APP_HOST := $(wildcard app/*.c) $(filter-out source/main_%.c,$(HOST_SRC))
build/nx2app-host: $(APP_HOST) $(HEADERS) $(wildcard app/*.h) $(sort $(call wolf,host-tls) $(call tls,host-tls)) $(SW2_OBJ:%=build/host/sw2/%.o)
	cc -std=gnu11 -Wall -Wextra -Werror $(SAN) $(VERSION_FLAG) $(TLS_FLAGS) $(APP_HOST) $(sort $(call wolf,host-tls) $(call tls,host-tls)) $(SW2_OBJ:%=build/host/sw2/%.o) -lstdc++ -lpthread -lm -o $@
build/host/sw2/%.o: $(SW2_DEPS)
	@mkdir -p $(@D)
	c++ $(SAN) $(SW2_FLAGS) $(SW2_NAMES) -c $(if $(filter sw2,$*),fast/sw2.cpp,$(SW2)/source/$*.cpp) -o $@
build/host/%.o: ../vendor/%.c ssh/user_settings.h
	@mkdir -p $(@D)
	cc -w $(SAN) $(WOLF_FLAGS) -c $< -o $@
build/host-tls/%.o: ../vendor/%.c ssh/user_settings.h
	@mkdir -p $(@D)
	cc -w $(SAN) $(TLS_FLAGS) -c $< -o $@
clean:
	rm -rf build $(TARGET).nso $(TARGET).nro
else
ifeq ($(strip $(DEVKITPRO)),)
$(error DEVKITPRO is not set. Install the ounce devkit (README.md), or run "make host")
endif
include $(DEVKITPRO)/libounce/switch2_rules
# kaiHEN's plugin runtime comes from vendor/libkaihen: the packaged one can be older than the
# kaiHEN on the console. Its headers must come before the package's, hence before CPPFLAGS.
KAIHEN := ../vendor/libkaihen
ARCH := $(SWITCH2_CPU) -mtp=soft -fPIE
COMMON := -g -Wall -Wextra -Werror -O2 -ffunction-sections -fdata-sections $(ARCH) -I$(KAIHEN)/include $(CPPFLAGS) -I$(LIBNX)/include $(VERSION_FLAG)
CFLAGS := -std=gnu11 $(COMMON)
CXXFLAGS := -std=gnu++20 -Wno-missing-field-initializers -fno-exceptions -fno-rtti $(COMMON)
LDFLAGS := -specs=$(LIBNX)/switch.specs -g $(ARCH) -Wl,--gc-sections -Wl,-Map,build/$(TARGET).map
LIBS := -L$(LIBNX)/lib -lounce_core -lm
OFILES := $(patsubst source/%.c,build/%.o,$(HOST_SRC)) build/plugin_runtime.o build/plugin_server.o $(call wolf,wolf) $(SW2_OBJ:%=build/sw2/%.o)
all: $(TARGET).nso $(TARGET).nro
build/%.o: source/%.c $(HEADERS)
	@mkdir -p build
	$(CC) $(CFLAGS) $(WOLF_FLAGS) -c $< -o $@
build/%.o: $(KAIHEN)/source/%.cpp $(wildcard $(KAIHEN)/source/*.h* $(KAIHEN)/include/kaihen/*.h)
	@mkdir -p build
	$(CXX) $(CXXFLAGS) -c $< -o $@
build/wolf/%.o: ../vendor/%.c ssh/user_settings.h
	@mkdir -p $(@D)
	$(CC) -w -O2 -ffunction-sections -fdata-sections $(ARCH) $(CPPFLAGS) -I$(LIBNX)/include $(WOLF_FLAGS) -c $< -o $@
build/sw2/%.o: $(SW2_DEPS)
	@mkdir -p $(@D)
	$(CXX) -g -O2 -ffunction-sections -fdata-sections $(ARCH) -D__SWITCH__ -DNDEBUG $(CPPFLAGS) -I$(LIBNX)/include $(SW2_FLAGS) $(SW2_NAMES) -c $(if $(filter sw2,$*),fast/sw2.cpp,$(SW2)/source/$*.cpp) -o $@
build/$(TARGET).elf: $(OFILES)
	$(CXX) $(LDFLAGS) $(OFILES) $(LIBS) -o $@
$(TARGET).nso: build/$(TARGET).elf
	elf2nso $< $@
build/app/%.o: app/%.c $(HEADERS) $(wildcard app/*.h)
	@mkdir -p $(@D)
	$(CC) $(CFLAGS) $(TLS_FLAGS) -c $< -o $@
build/tls/%.o: ../vendor/%.c ssh/user_settings.h
	@mkdir -p $(@D)
	$(CC) -w -O2 -ffunction-sections -fdata-sections $(ARCH) $(CPPFLAGS) -I$(LIBNX)/include $(TLS_FLAGS) -c $< -o $@
# The app carries the helper and the game loader, so that one file sets a console up.
build/app/pack.o: $(TARGET).nso nx2-game.nro
build/$(TARGET)-app.elf: $(patsubst app/%.c,build/app/%.o,$(wildcard app/*.c)) build/crypto.o $(call tls,tls)
	$(CC) $(LDFLAGS) $^ -L$(LIBNX)/lib -lounce_core -lm -o $@
build/$(TARGET).nacp: VERSION
	nacptool --create "nx2upload Companion" "nx2upload" "$(shell cat VERSION)" $@
# KaiCheat's module, made from its unchanged source
kaicheat: $(wildcard kaicheat/*-source.tar.gz)
	rm -rf build/kaicheat
	mkdir -p build/kaicheat
	tar xzf $< -C build/kaicheat --strip-components=1
	$(MAKE) -C build/kaicheat build/subsdk9
	cp build/kaicheat/build/subsdk9 kaicheat/subsdk9
	printf '{ "version": "%s", "sha256": "%s" }\n' "$(patsubst kaicheat/KaiCheat-%-source.tar.gz,%,$<)" "$$(sha256sum kaicheat/subsdk9 | cut -d' ' -f1)" > kaicheat/module.json
$(TARGET).nro: build/$(TARGET)-app.elf build/$(TARGET).nacp app/icon.jpg
	elf2nro $< $@ --icon=app/icon.jpg --nacp=build/$(TARGET).nacp
endif
