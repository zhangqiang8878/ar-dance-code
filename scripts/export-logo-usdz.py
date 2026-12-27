# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = ["usd-core==26.11", "numpy", "pillow"]
# ///
"""Export public/models/jierun-logo.glb to an animated Apple AR Quick Look USDZ package."""
import io
import json
import math
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image
from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade, UsdUtils, Vt

MODELS = Path(__file__).resolve().parents[1] / "public" / "models"
T = Sdf.ValueTypeNames


def export_logo():
    glb_path = MODELS / "jierun-logo.glb"
    usdz_path = MODELS / "jierun-logo.usdz"

    raw = glb_path.read_bytes()
    size = int.from_bytes(raw[12:16], "little")
    doc = json.loads(raw[20 : 20 + size])
    binary = raw[28 + size :]

    def view(index):
        v = doc["bufferViews"][index]
        offset = v.get("byteOffset", 0)
        return binary[offset : offset + v["byteLength"]]

    def array(index):
        a = doc["accessors"][index]
        dtype = {5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]]
        width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
        return np.frombuffer(
            view(a["bufferView"]), dtype, a["count"] * width, a.get("byteOffset", 0)
        ).reshape(-1, width)

    with TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        tex_dir = tmp_dir / "textures"
        tex_dir.mkdir(exist_ok=True)

        # Save embedded PNG/JPEG textures from GLB
        tex_files = {}
        for idx, img_info in enumerate(doc.get("images", [])):
            img_bytes = view(img_info["bufferView"])
            im = Image.open(io.BytesIO(img_bytes))
            out_tex = tex_dir / f"tex_{idx}.png"
            im.save(out_tex)
            tex_files[idx] = f"textures/tex_{idx}.png"

        scene_path = tmp_dir / "jierun_logo.usdc"
        stage = Usd.Stage.CreateNew(str(scene_path))
        UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
        UsdGeom.SetStageMetersPerUnit(stage, 1.0)

        fps = 24
        dur_sec = 8.0
        total_frames = int(fps * dur_sec)
        stage.SetTimeCodesPerSecond(fps)
        stage.SetStartTimeCode(0)
        stage.SetEndTimeCode(total_frames)

        root = UsdGeom.Xform.Define(stage, "/JierunLogo")
        stage.SetDefaultPrim(root.GetPrim())

        # Animated spinning + weightlessly floating pivot xform
        spin_xf = UsdGeom.Xform.Define(stage, "/JierunLogo/SpinPivot")
        t_op = spin_xf.AddTranslateOp()
        r_op = spin_xf.AddRotateYOp()
        for f in range(total_frames + 1):
            u = f / total_frames
            y_bob = 0.56 + math.sin(u * math.pi * 4.0) * 0.028
            t_op.Set(Gf.Vec3d(0.0, y_bob, 0.0), Usd.TimeCode(f))
            r_op.Set(float(u * 360.0), Usd.TimeCode(f))

        # Materials
        mat_scope = UsdGeom.Scope.Define(stage, "/JierunLogo/Materials")
        usd_materials = {}
        for m_idx, m_info in enumerate(doc.get("materials", [])):
            m_name = m_info.get("name", f"Mat_{m_idx}").replace(" ", "_")
            mat = UsdShade.Material.Define(stage, f"/JierunLogo/Materials/{m_name}")
            pbr = UsdShade.Shader.Define(stage, f"/JierunLogo/Materials/{m_name}/PreviewSurface")
            pbr.CreateIdAttr("UsdPreviewSurface")

            mr = m_info.get("pbrMetallicRoughness", {})
            base_fac = mr.get("baseColorFactor", [1, 1, 1, 1])
            metallic = float(mr.get("metallicFactor", 0.8))
            roughness = float(mr.get("roughnessFactor", 0.25))

            st_reader = UsdShade.Shader.Define(stage, f"/JierunLogo/Materials/{m_name}/PrimvarST")
            st_reader.CreateIdAttr("UsdPrimvarReader_float2")
            st_reader.CreateInput("varname", T.Token).Set("st")
            st_out = st_reader.CreateOutput("result", T.Float2)

            if "baseColorTexture" in mr:
                t_idx = doc["textures"][mr["baseColorTexture"]["index"]]["source"]
                tex_sh = UsdShade.Shader.Define(stage, f"/JierunLogo/Materials/{m_name}/DiffuseTex")
                tex_sh.CreateIdAttr("UsdUVTexture")
                tex_sh.CreateInput("file", T.Asset).Set(tex_files[t_idx])
                tex_sh.CreateInput("sourceColorSpace", T.Token).Set("sRGB")
                tex_sh.CreateInput("wrapS", T.Token).Set("repeat")
                tex_sh.CreateInput("wrapT", T.Token).Set("repeat")
                tex_sh.CreateInput("st", T.Float2).ConnectToSource(st_out)
                tex_sh.CreateInput("scale", T.Float4).Set(
                    Gf.Vec4f(base_fac[0], base_fac[1], base_fac[2], base_fac[3])
                )
                rgb_out = tex_sh.CreateOutput("rgb", T.Color3f)
                pbr.CreateInput("diffuseColor", T.Color3f).ConnectToSource(rgb_out)
            else:
                pbr.CreateInput("diffuseColor", T.Color3f).Set(
                    Gf.Vec3f(base_fac[0], base_fac[1], base_fac[2])
                )

            pbr.CreateInput("metallic", T.Float).Set(metallic)
            pbr.CreateInput("roughness", T.Float).Set(0.24 if "Titanium" in m_name else 0.18)

            mat.CreateSurfaceOutput().ConnectToSource(pbr.ConnectableAPI(), "surface")
            usd_materials[m_idx] = mat

        # Meshes
        for mesh_idx, mesh_info in enumerate(doc.get("meshes", [])):
            mesh_name = mesh_info.get("name", f"Mesh_{mesh_idx}").replace(" ", "_")
            prim_info = mesh_info["primitives"][0]
            attrs = prim_info["attributes"]

            pos = array(attrs["POSITION"])
            nrm = array(attrs["NORMAL"]) if "NORMAL" in attrs else None
            uvs = array(attrs["TEXCOORD_0"]) if "TEXCOORD_0" in attrs else None
            if "indices" in prim_info:
                indices = array(prim_info["indices"]).reshape(-1).astype(np.int32)
            else:
                indices = np.arange(len(pos), dtype=np.int32)

            usd_mesh = UsdGeom.Mesh.Define(stage, f"/JierunLogo/SpinPivot/{mesh_name}")
            usd_mesh.CreatePointsAttr(Vt.Vec3fArray.FromNumpy(pos.astype(np.float32)))
            num_tris = len(indices) // 3
            usd_mesh.CreateFaceVertexCountsAttr(Vt.IntArray([3] * num_tris))
            usd_mesh.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(indices))
            usd_mesh.CreateSubdivisionSchemeAttr("none")
            usd_mesh.CreateExtentAttr(
                [
                    Gf.Vec3f(*pos.min(axis=0).tolist()),
                    Gf.Vec3f(*pos.max(axis=0).tolist()),
                ]
            )

            if nrm is not None:
                usd_mesh.CreateNormalsAttr(Vt.Vec3fArray.FromNumpy(nrm.astype(np.float32)))
                usd_mesh.SetNormalsInterpolation(UsdGeom.Tokens.vertex)

            if uvs is not None:
                # Flip V for USD texture coordinate convention
                uv_usd = uvs.astype(np.float32).copy()
                uv_usd[:, 1] = 1.0 - uv_usd[:, 1]
                st_attr = UsdGeom.PrimvarsAPI(usd_mesh).CreatePrimvar(
                    "st", T.TexCoord2fArray, UsdGeom.Tokens.vertex
                )
                st_attr.Set(Vt.Vec2fArray.FromNumpy(uv_usd))

            if "material" in prim_info and prim_info["material"] in usd_materials:
                UsdShade.MaterialBindingAPI(usd_mesh).Bind(usd_materials[prim_info["material"]])

        stage.GetRootLayer().Save()
        prev_cwd = os.getcwd()
        try:
            os.chdir(tmp_dir)
            ok = UsdUtils.CreateNewUsdzPackage(Sdf.AssetPath("jierun_logo.usdc"), str(usdz_path))
        finally:
            os.chdir(prev_cwd)
        assert ok, "CreateNewUsdzPackage failed"

    # Re-open USDZ to verify structural validity
    check = Usd.Stage.Open(str(usdz_path))
    assert check is not None
    prims = [str(p.GetPath()) for p in check.Traverse()]
    print(f"[LogoUSDZ] Exported {usdz_path} ({usdz_path.stat().st_size / 1024:.1f} KB), prims={len(prims)}")


if __name__ == "__main__":
    export_logo()
