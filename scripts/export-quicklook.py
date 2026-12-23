# /// script
# requires-python = ">=3.11,<3.12"
# dependencies = ["usd-core==26.11", "numpy", "pillow"]
# ///
"""Export the project's single-animation GLBs to skinned Quick Look packages."""
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from PIL import Image
from pxr import Gf, Sdf, Usd, UsdGeom, UsdShade, UsdSkel, UsdUtils, Vt

MODELS = Path(__file__).resolve().parents[1] / "public" / "models"
T = Sdf.ValueTypeNames


def export(name, directory):
    raw = (MODELS / (name + ".glb")).read_bytes()
    size = int.from_bytes(raw[12:16], "little")
    doc = json.loads(raw[20:20 + size])
    binary = raw[28 + size:]

    def view(index):
        v = doc["bufferViews"][index]
        offset = v.get("byteOffset", 0)
        return binary[offset:offset + v["byteLength"]]

    def array(index):
        a = doc["accessors"][index]
        dtype = {5121: "u1", 5123: "<u2", 5125: "<u4", 5126: "<f4"}[a["componentType"]]
        width = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4, "MAT4": 16}[a["type"]]
        return np.frombuffer(view(a["bufferView"]), dtype, a["count"] * width,
                             a.get("byteOffset", 0)).reshape(-1, width)

    scene = directory / "dance.usdc"
    stage = Usd.Stage.CreateNew(str(scene))
    UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
    UsdGeom.SetStageMetersPerUnit(stage, 1)
    root = UsdSkel.Root.Define(stage, "/Dance")
    stage.SetDefaultPrim(root.GetPrim())
    root.CreateExtentAttr([(-2, -0.2, -2), (2, 2.6, 2)])
    skeleton = UsdSkel.Skeleton.Define(stage, "/Dance/Rig")
    animation = UsdSkel.Animation.Define(stage, "/Dance/Motion")
    skin = doc["skins"][0]
    ids = skin["joints"]
    paths = {}
    nodes = doc["nodes"]

    def visit(i, prefix=""):
        paths[i] = prefix + nodes[i]["name"]
        for child in nodes[i].get("children", []):
            visit(child, paths[i] + "/")

    visit(skin["skeleton"])
    joints = [paths[i] for i in ids]
    assert UsdSkel.Topology(joints).Validate()[0]
    skeleton.CreateJointsAttr(joints)
    animation.CreateJointsAttr(joints)
    inverse = array(skin["inverseBindMatrices"]).reshape(-1, 4, 4)
    skeleton.CreateBindTransformsAttr(Vt.Matrix4dArray.FromNumpy(np.linalg.inv(inverse.astype(float))))
    UsdSkel.BindingAPI.Apply(skeleton.GetPrim()).CreateAnimationSourceRel().SetTargets([animation.GetPath()])
    clip = doc["animations"][0]
    tracks = {}
    times = array(clip["samplers"][0]["input"]).flatten()
    for c in clip["channels"]:
        sm = clip["samplers"][c["sampler"]]
        assert np.array_equal(times, array(sm["input"]).flatten())
        tracks[c["target"]["node"], c["target"]["path"]] = array(sm["output"])
    stage.SetTimeCodesPerSecond(24)
    stage.SetFramesPerSecond(24)
    stage.SetStartTimeCode(0)
    stage.SetEndTimeCode(float(times[-1]) * 24)
    for key, default, attr, cls in [
        ("translation", [0, 0, 0], animation.CreateTranslationsAttr(), Vt.Vec3fArray),
        ("rotation", [0, 0, 0, 1], animation.CreateRotationsAttr(), Vt.QuatfArray),
        ("scale", [1, 1, 1], animation.CreateScalesAttr(), Vt.Vec3hArray),
    ]:
        values = np.stack([tracks.get((i, key), np.tile(nodes[i].get(key, default), (len(times), 1)))
                           for i in ids], axis=1)
        attr.Set(cls.FromNumpy(values[0].astype(np.float32)))
        if key != "scale":
            for t, frame in zip(times, values):
                attr.Set(cls.FromNumpy(frame.astype(np.float32)), float(t) * 24)
    skeleton.CreateRestTransformsAttr(UsdSkel.MakeTransforms(
        animation.GetTranslationsAttr().Get(), animation.GetRotationsAttr().Get(),
        animation.GetScalesAttr().Get()))

    for node in nodes:
        if "mesh" not in node:
            continue
        assert doc["skins"][node["skin"]]["joints"] == ids
        p = doc["meshes"][node["mesh"]]["primitives"][0]
        attrs = p["attributes"]
        mesh = UsdGeom.Mesh.Define(stage, "/Dance/" + node["name"])
        mesh.CreateSubdivisionSchemeAttr("none")
        mesh.CreateDoubleSidedAttr(True)
        mesh.CreatePointsAttr(Vt.Vec3fArray.FromNumpy(array(attrs["POSITION"])))
        mesh.CreateNormalsAttr(Vt.Vec3fArray.FromNumpy(array(attrs["NORMAL"])))
        mesh.SetNormalsInterpolation("vertex")
        indices = array(p["indices"]).flatten().astype(np.int32)
        mesh.CreateFaceVertexIndicesAttr(Vt.IntArray.FromNumpy(indices))
        mesh.CreateFaceVertexCountsAttr([3] * (len(indices) // 3))
        uv = array(attrs["TEXCOORD_0"]).copy()
        uv[:, 1] = 1 - uv[:, 1]
        UsdGeom.PrimvarsAPI(mesh).CreatePrimvar("st", T.TexCoord2fArray, "vertex").Set(Vt.Vec2fArray.FromNumpy(uv))
        binding = UsdSkel.BindingAPI.Apply(mesh.GetPrim())
        binding.CreateSkeletonRel().SetTargets([skeleton.GetPath()])
        binding.CreateGeomBindTransformAttr(Gf.Matrix4d(1))
        binding.CreateJointIndicesPrimvar(False, 4).Set(Vt.IntArray.FromNumpy(array(attrs["JOINTS_0"]).flatten().astype(np.int32)))
        binding.CreateJointWeightsPrimvar(False, 4).Set(Vt.FloatArray.FromNumpy(array(attrs["WEIGHTS_0"]).flatten()))
        m = doc["materials"][p["material"]]
        path = "/Dance/Materials/M" + str(p["material"])
        mat = UsdShade.Material.Define(stage, path)

        def shader(suffix, token):
            obj = UsdShade.Shader.Define(stage, path + "/" + suffix)
            obj.CreateIdAttr(token)
            return obj

        surf = shader("Surface", "UsdPreviewSurface")
        mat.CreateSurfaceOutput().ConnectToSource(surf.CreateOutput("surface", T.Token))
        st = shader("UV", "UsdPrimvarReader_float2")
        st.CreateInput("varname", T.String).Set("st")
        tex = shader("Color", "UsdUVTexture")
        idx = m["pbrMetallicRoughness"]["baseColorTexture"]["index"]
        image = doc["images"][doc["textures"][idx]["source"]]
        file = "map" + str(idx) + ".png"
        Image.open(io.BytesIO(view(image["bufferView"]))).convert("RGBA").save(directory / file)
        tex.CreateInput("file", T.Asset).Set(Sdf.AssetPath("./" + file))
        tex.CreateInput("sourceColorSpace", T.Token).Set("sRGB")
        tex.CreateInput("st", T.Float2).ConnectToSource(st.CreateOutput("result", T.Float2))
        surf.CreateInput("diffuseColor", T.Color3f).ConnectToSource(tex.CreateOutput("rgb", T.Float3))
        surf.CreateInput("roughness", T.Float).Set(0.65)
        if m.get("alphaMode") in ("MASK", "BLEND"):
            surf.CreateInput("opacity", T.Float).ConnectToSource(tex.CreateOutput("a", T.Float))
            if m["alphaMode"] == "MASK":
                surf.CreateInput("opacityThreshold", T.Float).Set(m.get("alphaCutoff", 0.5))
        UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).Bind(mat)
    stage.GetRootLayer().Save()
    out = directory / (name + ".usdz")
    assert UsdUtils.CreateNewARKitUsdzPackage(Sdf.AssetPath(str(scene)), str(out))
    packed = Usd.Stage.Open(str(out))
    cache = UsdSkel.Cache()
    cache.Populate(UsdSkel.Root.Get(packed, "/Dance"), Usd.PrimDefaultPredicate)
    query = cache.GetSkelQuery(UsdSkel.Skeleton.Get(packed, "/Dance/Rig"))
    assert query.HasBindPose() and query.GetAnimQuery()
    assert len(query.GetJointOrder()) == len(ids)
    assert query.ComputeSkinningTransforms(0) != query.ComputeSkinningTransforms(6)
    assert not UsdUtils.ComputeAllDependencies(str(out))[2]
    (MODELS / out.name).write_bytes(out.read_bytes())
    print(name, out.stat().st_size, len(times), "keys", len(ids), "joints")


for dance in ("SambaDance", "WaveHipHop", "SnakeHipHop"):
    with TemporaryDirectory() as folder:
        export(dance, Path(folder))

