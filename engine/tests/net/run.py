#!/usr/bin/env python3
"""Verify engine/kizu/engine/net.kizu, mac_steam.kizu, and win_steam.kizu:
- LoopNet 4-peer and 8-peer host/join/leave/host-migration/unicast/broadcast/non-member-drop
- +connect_lobby argument parsing
- Graceful fallback (available == false) when libsteam_api.dylib is absent
- Mock libsteam_api.dylib end-to-end flat-C binding verification on macOS
- wasm32-browser build & execution parity + stack safety
"""

import os
import platform
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]

MOCK_STEAM_C = r"""
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    int32_t m_hSteamUser;
    int32_t m_iCallback;
    uint8_t *m_pubParam;
    int32_t m_cubParam;
} CallbackMsg_t;

#pragma pack(push, 4)
typedef struct {
    int32_t m_eResult;
    uint64_t m_ulSteamIDLobby;
} LobbyCreated_t;

typedef struct {
    uint64_t m_ulSteamIDLobby;
    uint32_t m_rgfChatPermissions;
    uint8_t m_bLocked;
    uint8_t pad[3];
    uint32_t m_EChatRoomEnterResponse;
} LobbyEnter_t;

typedef struct {
    uint64_t m_hAsyncCall;
    int32_t m_iCallback;
    uint32_t m_cubParam;
} SteamAPICallCompleted_t;

typedef struct {
    uint64_t m_steamIDRemote;
} P2PSessionRequest_t;

typedef struct {
    uint64_t m_steamIDLobby;
    uint64_t m_steamIDFriend;
} GameLobbyJoinRequested_t;
#pragma pack(pop)

static uint64_t g_my_id = 76561198000000100ULL;
static uint64_t g_peer2 = 76561198000000200ULL;
static uint64_t g_outsider = 76561198000000999ULL;
static uint64_t g_lobby = 109775240000000777ULL;
static uint64_t g_join_target_1 = 109775240000000888ULL;
static uint64_t g_join_target_2 = 109775240000000999ULL;
static uint64_t g_active_lobby = 0;
static uint64_t g_pending_join_target = 0;
static uint64_t g_pending_join_call = 0;
static int g_join_mode = 0;
static int g_join_cb_stage = 0;
static int g_join_frame = 0;
static int g_entered_1_frame = 0;
static int g_joined_target_2 = 0;
static int g_in_lobby = 0;
static int g_pending_create = 0;
static int g_sent_packets = 0;
static int g_accepted_peer2 = 0;
static int g_accepted_outsider = 0;
static int g_rich_presence_set = 0;
static int g_rich_presence_cleared = 0;
static int g_invite_opened = 0;
static int g_overlay_store_app = 0;
static int g_overlay_store_calls = 0;
static int g_overlay_url_calls = 0;
static int g_overlay_enabled = 1;
static int g_joinable_set = 0;
static int g_lobby_data_set = 0;
static int g_p2p_queue_stage = 0;
static int g_cb_stage = 0;
static SteamAPICallCompleted_t g_cb_done;
static P2PSessionRequest_t g_cb_req_ok;
static P2PSessionRequest_t g_cb_req_bad;
static GameLobbyJoinRequested_t g_cb_invite;

int32_t SteamAPI_InitFlat(char *err_msg) {
    (void)err_msg;
    const char *app = getenv("SteamAppId");
    if (!app || strcmp(app, "480") != 0) {
        return 2;
    }
    const char *jm = getenv("MOCK_STEAM_JOIN_MODE");
    if (jm && strcmp(jm, "1") == 0) {
        g_join_mode = 1;
    } else if (jm && strcmp(jm, "2") == 0) {
        g_join_mode = 2;
    } else if (jm && strcmp(jm, "3") == 0) {
        g_join_mode = 3;
    } else if (jm && strcmp(jm, "4") == 0) {
        g_join_mode = 4;
    }
    const char *ov_off = getenv("MOCK_STEAM_OVERLAY_OFF");
    if (ov_off && strcmp(ov_off, "1") == 0) {
        g_overlay_enabled = 0;
    }
    return 0;
}

void SteamAPI_RunCallbacks(void) {}

void SteamAPI_Shutdown(void) {
    if (g_join_mode == 1) {
        if (!g_rich_presence_set || !g_rich_presence_cleared || g_join_cb_stage != 3) {
            abort();
        }
        return;
    }
    if (g_join_mode == 2 || g_join_mode == 3) {
        if (g_join_cb_stage < 2 || g_joined_target_2 != 0) {
            abort();
        }
        return;
    }
    if (g_join_mode == 4) {
        if (g_p2p_queue_stage != 3) {
            abort();
        }
        return;
    }
    if (!g_rich_presence_set || !g_rich_presence_cleared || !g_accepted_peer2 ||
        g_accepted_outsider || !g_sent_packets || !g_invite_opened ||
        !g_joinable_set || !g_lobby_data_set ||
        g_overlay_store_calls != 2 || g_overlay_store_app != 480 || g_overlay_url_calls != 1) {
        abort();
    }
}

int32_t SteamAPI_GetHSteamPipe(void) { return 7; }
void SteamAPI_ManualDispatch_Init(void) {}
void SteamAPI_ManualDispatch_RunFrame(int32_t pipe) {
    (void)pipe;
    g_join_frame++;
}

bool SteamAPI_ManualDispatch_GetNextCallback(int32_t pipe, CallbackMsg_t *out) {
    (void)pipe;
    if (g_join_mode == 3) {
        if (g_pending_join_call && g_join_cb_stage == 0) {
            g_join_cb_stage = 1;
            g_cb_invite.m_steamIDLobby = g_join_target_2;
            g_cb_invite.m_steamIDFriend = g_peer2;
            out->m_hSteamUser = 1;
            out->m_iCallback = 333;
            out->m_pubParam = (uint8_t *)&g_cb_invite;
            out->m_cubParam = (int32_t)sizeof(g_cb_invite);
            return true;
        }
        if (g_pending_join_call && g_join_cb_stage == 1 && g_join_frame == 3) {
            g_join_cb_stage = 2;
            g_cb_done.m_hAsyncCall = g_pending_join_call;
            g_cb_done.m_iCallback = 504;
            g_cb_done.m_cubParam = (uint32_t)sizeof(LobbyEnter_t);
            out->m_hSteamUser = 1;
            out->m_iCallback = 703;
            out->m_pubParam = (uint8_t *)&g_cb_done;
            out->m_cubParam = (int32_t)sizeof(g_cb_done);
            return true;
        }
        return false;
    }
    if (g_join_mode == 4) {
        if (g_pending_join_call && g_join_cb_stage == 0) {
            g_join_cb_stage = 1;
            g_cb_done.m_hAsyncCall = g_pending_join_call;
            g_cb_done.m_iCallback = 504;
            g_cb_done.m_cubParam = (uint32_t)sizeof(LobbyEnter_t);
            out->m_hSteamUser = 1;
            out->m_iCallback = 703;
            out->m_pubParam = (uint8_t *)&g_cb_done;
            out->m_cubParam = (int32_t)sizeof(g_cb_done);
            return true;
        }
        return false;
    }
    if (g_join_mode == 2) {
        if (g_pending_join_call && g_join_cb_stage == 0) {
            g_join_cb_stage = 1;
            g_cb_invite.m_steamIDLobby = g_join_target_2;
            g_cb_invite.m_steamIDFriend = g_peer2;
            out->m_hSteamUser = 1;
            out->m_iCallback = 333;
            out->m_pubParam = (uint8_t *)&g_cb_invite;
            out->m_cubParam = (int32_t)sizeof(g_cb_invite);
            return true;
        }
        if (g_pending_join_call && g_join_cb_stage == 1 && g_join_frame >= 4) {
            g_join_cb_stage = 2;
            g_cb_done.m_hAsyncCall = g_pending_join_call;
            g_cb_done.m_iCallback = 504;
            g_cb_done.m_cubParam = (uint32_t)sizeof(LobbyEnter_t);
            out->m_hSteamUser = 1;
            out->m_iCallback = 703;
            out->m_pubParam = (uint8_t *)&g_cb_done;
            out->m_cubParam = (int32_t)sizeof(g_cb_done);
            return true;
        }
        return false;
    }
    if (g_join_mode == 1) {
        if (g_pending_join_call && g_join_cb_stage == 0) {
            g_join_cb_stage = 1;
            g_cb_done.m_hAsyncCall = g_pending_join_call;
            g_cb_done.m_iCallback = 504;
            g_cb_done.m_cubParam = (uint32_t)sizeof(LobbyEnter_t);
            out->m_hSteamUser = 1;
            out->m_iCallback = 703;
            out->m_pubParam = (uint8_t *)&g_cb_done;
            out->m_cubParam = (int32_t)sizeof(g_cb_done);
            return true;
        }
        if (g_in_lobby && g_active_lobby == g_join_target_1 && g_join_cb_stage == 1 && !g_pending_join_call && g_join_frame > g_entered_1_frame) {
            g_join_cb_stage = 2;
            g_cb_invite.m_steamIDLobby = g_join_target_2;
            g_cb_invite.m_steamIDFriend = g_peer2;
            out->m_hSteamUser = 1;
            out->m_iCallback = 333;
            out->m_pubParam = (uint8_t *)&g_cb_invite;
            out->m_cubParam = (int32_t)sizeof(g_cb_invite);
            return true;
        }
        if (g_pending_join_call && g_join_cb_stage == 2) {
            g_join_cb_stage = 3;
            g_cb_done.m_hAsyncCall = g_pending_join_call;
            g_cb_done.m_iCallback = 504;
            g_cb_done.m_cubParam = (uint32_t)sizeof(LobbyEnter_t);
            out->m_hSteamUser = 1;
            out->m_iCallback = 703;
            out->m_pubParam = (uint8_t *)&g_cb_done;
            out->m_cubParam = (int32_t)sizeof(g_cb_done);
            return true;
        }
        return false;
    }
    if (g_pending_create && g_cb_stage == 0) {
        g_cb_stage = 1;
        g_cb_done.m_hAsyncCall = 9001ULL;
        g_cb_done.m_iCallback = 513;
        g_cb_done.m_cubParam = (uint32_t)sizeof(LobbyCreated_t);
        out->m_hSteamUser = 1;
        out->m_iCallback = 703;
        out->m_pubParam = (uint8_t *)&g_cb_done;
        out->m_cubParam = (int32_t)sizeof(g_cb_done);
        return true;
    }
    if (g_in_lobby && g_cb_stage == 1) {
        g_cb_stage = 2;
        g_cb_req_ok.m_steamIDRemote = g_peer2;
        out->m_hSteamUser = 1;
        out->m_iCallback = 1202;
        out->m_pubParam = (uint8_t *)&g_cb_req_ok;
        out->m_cubParam = (int32_t)sizeof(g_cb_req_ok);
        return true;
    }
    if (g_in_lobby && g_cb_stage == 2) {
        g_cb_stage = 3;
        g_cb_req_bad.m_steamIDRemote = g_outsider;
        out->m_hSteamUser = 1;
        out->m_iCallback = 1202;
        out->m_pubParam = (uint8_t *)&g_cb_req_bad;
        out->m_cubParam = (int32_t)sizeof(g_cb_req_bad);
        return true;
    }
    return false;
}

void SteamAPI_ManualDispatch_FreeLastCallback(int32_t pipe) { (void)pipe; }

bool SteamAPI_ManualDispatch_GetAPICallResult(int32_t pipe, uint64_t call, void *buf, int32_t cub, int32_t expected, bool *failed) {
    (void)pipe;
    if (failed) *failed = false;
    if (call == 9001ULL && expected == 513 && cub == (int32_t)sizeof(LobbyCreated_t)) {
        LobbyCreated_t r;
        r.m_eResult = 1;
        r.m_ulSteamIDLobby = g_lobby;
        memcpy(buf, &r, sizeof(r));
        g_in_lobby = 1;
        g_active_lobby = g_lobby;
        g_pending_create = 0;
        return true;
    }
    if (call == g_pending_join_call && expected == 504 && cub == (int32_t)sizeof(LobbyEnter_t)) {
        LobbyEnter_t r;
        memset(&r, 0, sizeof(r));
        r.m_ulSteamIDLobby = g_pending_join_target;
        r.m_EChatRoomEnterResponse = 1;
        memcpy(buf, &r, sizeof(r));
        g_in_lobby = 1;
        g_active_lobby = g_pending_join_target;
        if (g_active_lobby == g_join_target_1) {
            g_entered_1_frame = g_join_frame;
        }
        g_pending_join_call = 0;
        return true;
    }
    return false;
}

static int g_dummy_user = 1;
static int g_dummy_friends = 2;
static int g_dummy_mm = 3;
static int g_dummy_net = 4;
static int g_dummy_utils = 5;

void *SteamAPI_SteamUser_v023(void) { return &g_dummy_user; }
void *SteamAPI_SteamFriends_v017(void) { return &g_dummy_friends; }
void *SteamAPI_SteamMatchmaking_v009(void) { return &g_dummy_mm; }
void *SteamAPI_SteamNetworking_v006(void) { return &g_dummy_net; }
void *SteamAPI_SteamUtils_v011(void) { return &g_dummy_utils; }

bool SteamAPI_ISteamUtils_IsOverlayEnabled(void *self) {
    (void)self;
    return g_overlay_enabled != 0;
}

void SteamAPI_ISteamFriends_ActivateGameOverlayToStore(void *self, uint32_t app_id, int32_t flag) {
    (void)self;
    if (flag == 0) {
        g_overlay_store_app = (int)app_id;
        g_overlay_store_calls++;
    }
}

void SteamAPI_ISteamFriends_ActivateGameOverlayToWebPage(void *self, const char *url, int32_t mode) {
    (void)self;
    if (url && mode == 0 && strcmp(url, "https://example.com/") == 0) {
        g_overlay_url_calls++;
    }
}

uint64_t SteamAPI_ISteamUser_GetSteamID(void *self) {
    (void)self;
    return g_my_id;
}

const char *SteamAPI_ISteamFriends_GetFriendPersonaName(void *self, uint64_t id) {
    (void)self;
    if (id == g_my_id) return "Host1";
    if (id == g_peer2) return "Peer2";
    return "Unknown";
}

void SteamAPI_ISteamFriends_ActivateGameOverlayInviteDialog(void *self, uint64_t lid) {
    (void)self;
    if (lid == g_lobby) g_invite_opened = 1;
}

bool SteamAPI_ISteamFriends_SetRichPresence(void *self, const char *key, const char *val) {
    (void)self;
    if (key && strcmp(key, "connect") == 0 && val) {
        if (strcmp(val, "+connect_lobby 109775240000000777") == 0 ||
            strcmp(val, "+connect_lobby 109775240000000888") == 0 ||
            strcmp(val, "+connect_lobby 109775240000000999") == 0) {
            g_rich_presence_set = 1;
        }
        if (val[0] == '\0') g_rich_presence_cleared = 1;
    }
    return true;
}

uint64_t SteamAPI_ISteamMatchmaking_CreateLobby(void *self, int32_t lobby_type, int32_t max_members) {
    (void)self;
    if (lobby_type == 1 && max_members == 4) {
        g_pending_create = 1;
        return 9001ULL;
    }
    const char *ov_off = getenv("MOCK_STEAM_OVERLAY_OFF");
    if (ov_off && strcmp(ov_off, "1") == 0) {
        g_overlay_enabled = 0;
    }
    return 0;
}

uint64_t SteamAPI_ISteamMatchmaking_JoinLobby(void *self, uint64_t lid) {
    (void)self;
    if (lid == g_join_target_2) {
        g_joined_target_2 = 1;
    }
    g_pending_join_target = lid;
    g_pending_join_call = (lid == g_join_target_2) ? 9003ULL : 9002ULL;
    return g_pending_join_call;
}

void SteamAPI_ISteamMatchmaking_LeaveLobby(void *self, uint64_t lid) {
    (void)self;
    if (lid == g_active_lobby) {
        g_in_lobby = 0;
        g_active_lobby = 0;
    }
}

bool SteamAPI_ISteamMatchmaking_SetLobbyJoinable(void *self, uint64_t lid, bool joinable) {
    (void)self;
    if (lid == g_lobby && !joinable) g_joinable_set = 1;
    return true;
}

bool SteamAPI_ISteamMatchmaking_SetLobbyData(void *self, uint64_t lid, const char *k, const char *v) {
    (void)self;
    if (lid == g_lobby && k && v && strcmp(k, "mode") == 0 && strcmp(v, "versus") == 0) {
        g_lobby_data_set = 1;
        return true;
    }
    return false;
}

uint64_t SteamAPI_ISteamMatchmaking_GetLobbyOwner(void *self, uint64_t lid) {
    (void)self;
    return (g_in_lobby && lid == g_active_lobby) ? g_my_id : 0;
}

int32_t SteamAPI_ISteamMatchmaking_GetNumLobbyMembers(void *self, uint64_t lid) {
    (void)self;
    if (!g_in_lobby || lid != g_active_lobby) return 0;
    if (g_join_mode == 4 && g_join_frame >= 3) return 1;
    return 2;
}

uint64_t SteamAPI_ISteamMatchmaking_GetLobbyMemberByIndex(void *self, uint64_t lid, int32_t idx) {
    (void)self;
    if (!g_in_lobby || lid != g_active_lobby) return 0;
    if (g_join_mode == 4 && g_join_frame >= 3) return g_my_id;
    return idx == 0 ? g_my_id : g_peer2;
}

bool SteamAPI_ISteamNetworking_AcceptP2PSessionWithUser(void *self, uint64_t remote) {
    (void)self;
    if (remote == g_peer2) g_accepted_peer2 = 1;
    if (remote == g_outsider) g_accepted_outsider = 1;
    return true;
}

bool SteamAPI_ISteamNetworking_CloseP2PSessionWithUser(void *self, uint64_t remote) {
    (void)self;
    (void)remote;
    return true;
}

bool SteamAPI_ISteamNetworking_SendP2PPacket(void *self, uint64_t remote, const void *data, uint32_t size, int32_t send_type, int32_t channel) {
    (void)self;
    if (remote == g_peer2 && size == 11 && memcmp(data, "hello-steam", 11) == 0 && send_type == 2 && channel == 0) {
        g_sent_packets++;
        return true;
    }
    return false;
}

bool SteamAPI_ISteamNetworking_IsP2PPacketAvailable(void *self, uint32_t *out_size, int32_t channel) {
    (void)self;
    (void)channel;
    if (g_join_mode == 4) {
        if (!g_in_lobby) return false;
        if (g_join_frame == 3 && g_p2p_queue_stage == 0) {
            *out_size = 7;
            return true;
        }
        if (g_join_frame == 3 && g_p2p_queue_stage == 1) {
            *out_size = 5;
            return true;
        }
        if (g_join_frame == 4 && g_p2p_queue_stage == 2) {
            *out_size = 4;
            return true;
        }
        return false;
    }
    if (!g_in_lobby || g_sent_packets == 0) return false;
    if (g_p2p_queue_stage == 0) {
        *out_size = 7;
        return true;
    }
    if (g_p2p_queue_stage == 1) {
        *out_size = 5;
        return true;
    }
    if (g_p2p_queue_stage == 2) {
        *out_size = 5000;
        return true;
    }
    return false;
}

bool SteamAPI_ISteamNetworking_ReadP2PPacket(void *self, void *dest, uint32_t dest_size, uint32_t *out_size, uint64_t *out_remote, int32_t channel) {
    (void)self;
    (void)channel;
    if (g_join_mode == 4) {
        if (g_p2p_queue_stage == 0) {
            g_p2p_queue_stage = 1;
            if (dest_size < 7) return false;
            memcpy(dest, "disband", 7);
            *out_size = 7;
            *out_remote = g_peer2;
            return true;
        }
        if (g_p2p_queue_stage == 1) {
            g_p2p_queue_stage = 2;
            if (dest_size < 5) return false;
            memcpy(dest, "spoof", 5);
            *out_size = 5;
            *out_remote = g_outsider;
            return true;
        }
        if (g_p2p_queue_stage == 2) {
            g_p2p_queue_stage = 3;
            if (dest_size < 4) return false;
            memcpy(dest, "late", 4);
            *out_size = 4;
            *out_remote = g_peer2;
            return true;
        }
        return false;
    }
    if (g_p2p_queue_stage == 0) {
        g_p2p_queue_stage = 1;
        if (dest_size < 7) return false;
        memcpy(dest, "from-p2", 7);
        *out_size = 7;
        *out_remote = g_peer2;
        return true;
    }
    if (g_p2p_queue_stage == 1) {
        g_p2p_queue_stage = 2;
        if (dest_size < 5) return false;
        memcpy(dest, "spoof", 5);
        *out_size = 5;
        *out_remote = g_outsider;
        return true;
    }
    if (g_p2p_queue_stage == 2) {
        g_p2p_queue_stage = 3;
        *out_size = 5000;
        *out_remote = g_peer2;
        return true;
    }
    return false;
}
"""


def find_kizu():
    env = os.environ.get("KIZU")
    if env:
        return env
    found = shutil.which("kizu")
    if found:
        return found
    for candidate in sorted((ROOT / "build/kizu").glob("kizu-*/bin/kizu"), reverse=True):
        if candidate.is_file():
            return str(candidate)
    return str(ROOT / "tools/kizu")


def main():
    kizu = find_kizu()
    with tempfile.TemporaryDirectory(prefix="kega-net-p2p-") as tmp:
        work = Path(tmp).resolve()
        package = work / "package"
        src = package / "src"
        shutil.copytree(ROOT / "engine/kizu/engine", src / "engine")
        shutil.copy(HERE / "net_test.kizu", src / "main.kizu")
        (package / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n',
            encoding="utf-8",
        )
        exe = work / ("probe.exe" if os.name == "nt" else "probe")
        subprocess.run([kizu, "build", "--target", "native", "--opt", "-o", str(exe), str(package)], check=True)

        env = os.environ.copy()
        env.pop("SteamAppId", None)
        env.pop("SteamGameId", None)

        done = subprocess.run([str(exe)], cwd=work, env=env, capture_output=True, text=True)
        if done.returncode != 0 or "net_p2p ok" not in done.stdout:
            raise SystemExit(f"native net_test failed ({done.returncode}):\nstdout:\n{done.stdout}\nstderr:\n{done.stderr}")

        done_arg = subprocess.run(
            [str(exe), "+connect_lobby", "109775240917154222"],
            cwd=work,
            env=env,
            capture_output=True,
            text=True,
        )
        if done_arg.returncode != 0 or "net_p2p ok" not in done_arg.stdout:
            raise SystemExit(
                f"native net_test (+connect_lobby) failed ({done_arg.returncode}):\nstdout:\n{done_arg.stdout}\nstderr:\n{done_arg.stderr}"
            )

        if platform.system() == "Darwin" and shutil.which("cc"):
            mock_c = work / "mock_steam.c"
            mock_dylib = work / "libsteam_api.dylib"
            mock_c.write_text(MOCK_STEAM_C, encoding="utf-8")
            subprocess.run(["cc", "-shared", "-fPIC", "-O2", "-o", str(mock_dylib), str(mock_c)], check=True)
            done_mock = subprocess.run(
                [str(exe), "--mock-steam"],
                cwd=work,
                env=env,
                capture_output=True,
                text=True,
            )
            if done_mock.returncode != 0 or "net_p2p ok" not in done_mock.stdout:
                raise SystemExit(
                    f"mock steam test failed ({done_mock.returncode}):\nstdout:\n{done_mock.stdout}\nstderr:\n{done_mock.stderr}"
                )
            join_env = env.copy()
            join_env["MOCK_STEAM_JOIN_MODE"] = "1"
            done_mock_join = subprocess.run(
                [str(exe), "--mock-steam-join", "+connect_lobby", "109775240000000888"],
                cwd=work,
                env=join_env,
                capture_output=True,
                text=True,
            )
            if done_mock_join.returncode != 0 or "net_p2p ok" not in done_mock_join.stdout:
                raise SystemExit(
                    f"mock steam join test failed ({done_mock_join.returncode}):\nstdout:\n{done_mock_join.stdout}\nstderr:\n{done_mock_join.stderr}"
                )
            cancel_env = env.copy()
            cancel_env["MOCK_STEAM_JOIN_MODE"] = "2"
            done_mock_cancel = subprocess.run(
                [str(exe), "--mock-steam-leave-cancel"],
                cwd=work,
                env=cancel_env,
                capture_output=True,
                text=True,
            )
            if done_mock_cancel.returncode != 0 or "net_p2p ok" not in done_mock_cancel.stdout:
                raise SystemExit(
                    f"mock steam leave-cancel test failed ({done_mock_cancel.returncode}):\nstdout:\n{done_mock_cancel.stdout}\nstderr:\n{done_mock_cancel.stderr}"
                )
            stl_env = env.copy()
            stl_env["MOCK_STEAM_JOIN_MODE"] = "3"
            done_mock_stl = subprocess.run(
                [str(exe), "--mock-steam-same-tick-leave"],
                cwd=work,
                env=stl_env,
                capture_output=True,
                text=True,
            )
            if done_mock_stl.returncode != 0 or "net_p2p ok" not in done_mock_stl.stdout:
                raise SystemExit(
                    f"mock steam same-tick-leave test failed ({done_mock_stl.returncode}):\nstdout:\n{done_mock_stl.stdout}\nstderr:\n{done_mock_stl.stderr}"
                )
            disband_env = env.copy()
            disband_env["MOCK_STEAM_JOIN_MODE"] = "4"
            done_mock_disband = subprocess.run(
                [str(exe), "--mock-steam-disband-p2p"],
                cwd=work,
                env=disband_env,
                capture_output=True,
                text=True,
            )
            if done_mock_disband.returncode != 0 or "net_p2p ok" not in done_mock_disband.stdout:
                raise SystemExit(
                    f"mock steam disband-p2p test failed ({done_mock_disband.returncode}):\nstdout:\n{done_mock_disband.stdout}\nstderr:\n{done_mock_disband.stderr}"
                )
            mock_dylib.unlink()
            print("net_p2p mock steam (macOS dylib): ok")

        dist = work / "dist"
        subprocess.run(
            [kizu, "build", "--target", "wasm32-browser", "--emit", "esm", "--opt", "-o", str(dist), str(package)],
            check=True,
        )
        runner = work / "run_wasm.mjs"
        wasm_helper = (ROOT / "engine/tests/wasm.mjs").as_uri()
        runner.write_text(
            f'import {{ loadWasm }} from "{wasm_helper}";\n'
            'const wasm = await loadWasm(process.argv[2], {});\n'
            'const ok = wasm.net_wasm_check();\n'
            'if (ok !== 1) { console.error("wasm net check failed:", ok); process.exit(1); }\n'
            'console.log("net_p2p wasm: ok");\n',
            encoding="utf-8",
        )
        node = shutil.which("node") or "node"
        subprocess.run([node, str(runner), str(dist)], check=True)

        win_pkg = work / "win_pkg"
        shutil.copytree(ROOT / "engine/kizu/engine", win_pkg / "src/engine")
        (win_pkg / "kizu.toml").write_text(
            '[package]\nname = "probe"\nversion = "0.1.0"\n[modules]\npaths = ["src"]\n',
            encoding="utf-8",
        )
        (win_pkg / "src/main.kizu").write_text(
            'import probe::engine;\n'
            'export "c" fn win_steam_probe() -> i32 {\n'
            '    var s = engine::steam_session_open(480);\n'
            '    var l = engine::new_net_lobby();\n'
            '    var o = engine::new_net_outbox();\n'
            '    var i = engine::new_net_inbox();\n'
            '    engine::cmd_host(var o, 4, true);\n'
            '    engine::cmd_join(var o, 12345);\n'
            '    engine::cmd_send(var o, 0, "hi");\n'
            '    engine::cmd_invite(var o);\n'
            '    engine::cmd_set_joinable(var o, false);\n'
            '    engine::cmd_leave(var o);\n'
            '    engine::steam_session_step(var s, var l, var o, var i);\n'
            '    engine::steam_session_set_lobby_data(s, "k", "v");\n'
            '    let _ = engine::steam_session_open_store(s, 480);\n'
            '    let _ = engine::steam_session_open_url(s, "https://store.steampowered.com/app/480/");\n'
            '    engine::steam_session_pump(var s);\n'
            '    engine::steam_session_close(var s);\n'
            '    return 0;\n'
            '}\n',
            encoding="utf-8",
        )
        win_obj = work / "win_probe.obj"
        subprocess.run(
            [
                kizu,
                "build",
                "--target",
                "native",
                "--triple",
                "x86_64-w64-windows-gnu",
                "--emit",
                "unit-obj",
                "-o",
                str(win_obj),
                str(win_pkg),
            ],
            check=True,
        )
        assert win_obj.is_file() and win_obj.stat().st_size > 0, "win_steam unit-obj missing"
        print("net_p2p win unit-obj: ok")
        print("net_p2p: ok")


if __name__ == "__main__":
    main()
