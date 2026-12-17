#!/usr/bin/env python3
"""
Read-only PE64 static analyzer for Claude Desktop Windows native binaries:
- claude-native-binding.node (Rust napi-rs native module)
- chrome-native-host.exe (Chrome Native Messaging <-> Named Pipe bridge)

Extracts: PE sections, exports, full IAT imports, delay imports, embedded Rust
module/crate paths, WinRT/COM/DLL references, and all `cu*` N-API identifiers.
Zero third-party Python dependencies (pure stdlib).
"""
import glob
import os
import re
import struct
import sys


def find_claude_resources():
    candidates = sorted(
        glob.glob(r"C:\Program Files\WindowsApps\Claude_*\app\resources"),
        reverse=True,
    )
    if not candidates:
        raise FileNotFoundError("Claude Desktop WindowsApps directory not found")
    return candidates[0]


def parse_pe64(path):
    with open(path, "rb") as f:
        data = f.read()
    e_lfanew = struct.unpack_from("<I", data, 0x3C)[0]
    assert data[e_lfanew : e_lfanew + 4] == b"PE\x00\x00", "Not a PE file"
    _, num_sections, _, _, _, opt_size, _ = struct.unpack_from(
        "<HHIIIHH", data, e_lfanew + 4
    )
    opt_off = e_lfanew + 24
    magic = struct.unpack_from("<H", data, opt_off)[0]
    assert magic == 0x20B, f"Not PE32+ (64-bit): {hex(magic)}"
    image_base = struct.unpack_from("<Q", data, opt_off + 24)[0]
    dd_off = opt_off + 112
    dirs = [struct.unpack_from("<II", data, dd_off + i * 8) for i in range(16)]

    sec_off = opt_off + opt_size
    sections = []
    for i in range(num_sections):
        off = sec_off + i * 40
        name = data[off : off + 8].rstrip(b"\x00").decode("latin1", errors="replace")
        vsize, va, raw_size, raw_ptr = struct.unpack_from("<IIII", data, off + 8)
        sections.append(
            {"name": name, "va": va, "vsize": vsize, "raw_ptr": raw_ptr, "raw_size": raw_size}
        )

    def rva_to_off(rva):
        for s in sections:
            if s["va"] <= rva < s["va"] + max(s["vsize"], s["raw_size"]):
                return s["raw_ptr"] + (rva - s["va"])
        return None

    def read_cstr(rva):
        off = rva_to_off(rva)
        if off is None:
            return ""
        end = data.find(b"\x00", off)
        return data[off:end].decode("latin1", errors="replace")

    imports = {}
    imp_rva, _ = dirs[1]
    if imp_rva:
        off = rva_to_off(imp_rva)
        while True:
            orig_first, _, _, name_rva, first_thunk = struct.unpack_from("<IIIII", data, off)
            if name_rva == 0:
                break
            dll = read_cstr(name_rva)
            funcs = []
            toff = rva_to_off(orig_first if orig_first else first_thunk)
            while toff is not None:
                val = struct.unpack_from("<Q", data, toff)[0]
                if val == 0:
                    break
                if val & (1 << 63):
                    funcs.append(f"Ordinal#{val & 0xFFFF}")
                else:
                    hoff = rva_to_off(val & 0x7FFFFFFF)
                    if hoff is not None:
                        end = data.find(b"\x00", hoff + 2)
                        funcs.append(data[hoff + 2 : end].decode("latin1", errors="replace"))
                toff += 8
            imports[dll] = funcs
            off += 20

    exports = []
    exp_rva, _ = dirs[0]
    if exp_rva:
        off = rva_to_off(exp_rva)
        _, _, _, _, _, _, _, num_names, addr_funcs, addr_names, addr_ords = (
            struct.unpack_from("<IIHHIIIIIII", data, off)
        )
        names_off = rva_to_off(addr_names)
        ords_off = rva_to_off(addr_ords)
        funcs_off = rva_to_off(addr_funcs)
        for i in range(num_names):
            nrva = struct.unpack_from("<I", data, names_off + i * 4)[0]
            ord_idx = struct.unpack_from("<H", data, ords_off + i * 2)[0]
            frva = struct.unpack_from("<I", data, funcs_off + ord_idx * 4)[0]
            exports.append((read_cstr(nrva), hex(frva)))

    return {
        "size": len(data),
        "image_base": hex(image_base),
        "sections": sections,
        "imports": imports,
        "exports": exports,
        "data": data,
    }


def main():
    res_dir = sys.argv[1] if len(sys.argv) > 1 else find_claude_resources()
    targets = [
        (
            "claude-native-binding.node",
            os.path.join(
                res_dir,
                r"app.asar.unpacked\node_modules\@ant\claude-native\claude-native-binding.node",
            ),
        ),
        ("chrome-native-host.exe", os.path.join(res_dir, "chrome-native-host.exe")),
    ]

    for label, path in targets:
        if not os.path.exists(path):
            print(f"[SKIP] Missing: {path}")
            continue
        pe = parse_pe64(path)
        data = pe["data"]
        print(f"\n==================== {label} ({pe['size']} bytes) ====================")
        print("Sections:", [(s["name"], hex(s["va"]), s["raw_size"]) for s in pe["sections"]])
        print("Exports:", pe["exports"])
        print(f"Import DLLs ({len(pe['imports'])}):")
        for dll, funcs in sorted(pe["imports"].items()):
            print(f"  {dll} ({len(funcs)}): {', '.join(sorted(funcs))}")

        rs_paths = sorted(
            set(m.decode("utf-8", "ignore") for m in re.findall(rb"src[\\/][A-Za-z0-9_\\/.-]+\.rs", data))
        )
        print(f"\nEmbedded src/*.rs modules ({len(rs_paths)}):")
        for p in rs_paths:
            if "platform" in p or "app_scoped" in p or "capture" in p or "pointer" in p or "input" in p:
                print("  ", p)

        winrt = sorted(
            set(m.decode("ascii", "ignore") for m in re.findall(rb"Windows\.[A-Za-z0-9_.]{4,80}", data))
        )
        if winrt:
            print(f"\nWinRT Activatable Classes ({len(winrt)}):", ", ".join(winrt[:30]))

        cu_syms = sorted(
            set(m.decode("utf-8", "ignore") for m in re.findall(rb"\bcu[A-Z][A-Za-z0-9_]{2,60}\b", data))
        )
        print(f"\ncu* identifiers ({len(cu_syms)}):", ", ".join(cu_syms))


if __name__ == "__main__":
    main()
