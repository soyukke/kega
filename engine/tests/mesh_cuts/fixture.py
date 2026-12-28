import json
import struct
import zlib
from pathlib import Path


def make(directory):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    blob = bytearray()
    views = []
    accessors = []
    def view(data):
        while len(blob) % 4:
            blob.append(0)
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=len(data)))
        blob.extend(data)
        return len(views)-1
    def attr(data, width, kind):
        idx = view(struct.pack('<'+'f'*len(data), *data))
        accessors.append(dict(bufferView=idx, componentType=5126, count=len(data)//width, type=kind))
        return len(accessors)-1
    positions, normals, uv, indices = [], [], [], []
    faces = [([(-1,0,-1),(-1,3,-1),(1,3,-1),(1,0,-1)],(0,0,-1)), ([(1,0,1),(1,3,1),(-1,3,1),(-1,0,1)],(0,0,1)), ([(-1,0,1),(-1,3,1),(-1,3,-1),(-1,0,-1)],(-1,0,0)), ([(1,0,-1),(1,3,-1),(1,3,1),(1,0,1)],(1,0,0)), ([(-1,3,-1),(-1,3,1),(1,3,1),(1,3,-1)],(0,1,0)), ([(-1,0,1),(-1,0,-1),(1,0,-1),(1,0,1)],(0,-1,0))]
    for points, normal in faces:
        base = len(positions)//3
        for p in points:
            positions.extend(p)
            normals.extend(normal)
        uv.extend([0,1,0,0,1,0,1,1])
        indices.extend([base,base+1,base+2,base,base+2,base+3])
    pa, na, ua = attr(positions,3,'VEC3'),attr(normals,3,'VEC3'),attr(uv,2,'VEC2')
    accessors[pa].update(min=[-1,0,-1],max=[1,3,1])
    iv = view(struct.pack('<'+'H'*len(indices),*indices))
    accessors.append(dict(bufferView=iv,componentType=5123,count=len(indices),type='SCALAR'))
    second = attr([v * 0.5 for v in uv], 2, 'VEC2')
    colors = len(accessors)
    tint = view(bytes([176, 240, 255, 255] * (len(positions) // 3)))
    accessors.append(dict(bufferView=tint, componentType=5121, normalized=True, count=len(positions)//3, type='VEC4'))
    def chunk(kind,data):
        return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data)&0xffffffff)
    pixels=bytearray()
    for y in range(64):
        pixels.append(0)
        for x in range(64):
            window = x%16 in range(3,12) and y%12 in range(3,9)
            pixels.extend((28,74,100) if window else (180,164,136))
    png=b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',64,64,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(pixels))+chunk(b'IEND',b'')
    image=view(png)
    doc=dict(asset=dict(version='2.0'),buffers=[dict(byteLength=len(blob))],bufferViews=views,accessors=accessors,images=[dict(bufferView=image,mimeType='image/png')],textures=[dict(source=0)],materials=[dict(pbrMetallicRoughness=dict(baseColorTexture=dict(index=0),metallicFactor=0,roughnessFactor=0.65))],meshes=[dict(primitives=[dict(attributes=dict(POSITION=pa,NORMAL=na,TEXCOORD_0=ua),indices=3,material=0)])],nodes=[dict(mesh=0)],scenes=[dict(nodes=[0])],scene=0)
    doc["meshes"][0]["primitives"][0]["attributes"].update(TEXCOORD_1=second, COLOR_0=colors)
    doc["extensionsUsed"] = ["KHR_texture_transform"]
    texture = doc["materials"][0]["pbrMetallicRoughness"]["baseColorTexture"]
    texture["extensions"] = {"KHR_texture_transform": {"texCoord": 1, "scale": [2, 2], "offset": [0.125, 0.0]}}
    js=json.dumps(doc).encode()
    js+=b' '*((-len(js))%4)
    blob.extend(b'\0'*((-len(blob))%4))
    result=struct.pack('<III',0x46546c67,2,28+len(js)+len(blob))+struct.pack('<II',len(js),0x4e4f534a)+js+struct.pack('<II',len(blob),0x004e4942)+blob
    (directory/'facade.glb').write_bytes(result)
