//! Unity objects as plain values. Every bundle of this game carries the layout
//! of each type it holds, so ONE walker reads them all, and a game update that
//! adds a field to a type changes nothing here.

use crate::read::Reader;
use crate::{ArtError, Result};
use std::sync::Arc;

const ALIGN_AFTER: u32 = 0x4000;
const COMMON: &str = include_str!("common_strings.txt");

#[derive(Debug, Clone)]
pub enum Value {
    Int(i64),
    Num(f64),
    Text(String),
    /// Lists of numbers stay packed: a mesh is hundreds of thousands of them.
    Bytes(Vec<u8>),
    Floats(Vec<f32>),
    Words(Vec<u32>),
    List(Vec<Value>),
    Map(Vec<(Arc<str>, Value)>),
    Pair(Box<(Value, Value)>),
}

#[derive(Debug)]
pub struct TypeNode {
    kind: String,
    name: Arc<str>,
    size: i32,
    align: bool,
    children: Vec<TypeNode>,
}

static NONE: Value = Value::List(Vec::new());

impl Value {
    /// A member, or an empty list where there is none: a missing field reads
    /// as "nothing", and the caller's own default takes over.
    pub fn at(&self, name: &str) -> &Value {
        match self {
            Value::Map(m) => m.iter().find(|(k, _)| **k == *name).map_or(&NONE, |(_, v)| v),
            _ => &NONE,
        }
    }
    pub fn int(&self) -> i64 {
        match self {
            Value::Int(i) => *i,
            Value::Num(n) => *n as i64,
            _ => 0,
        }
    }
    pub fn num(&self) -> f32 {
        match self {
            Value::Int(i) => *i as f32,
            Value::Num(n) => *n as f32,
            _ => 0.0,
        }
    }
    pub fn text(&self) -> &str {
        match self {
            Value::Text(s) => s,
            _ => "",
        }
    }
    pub fn bytes(&self) -> &[u8] {
        match self {
            Value::Bytes(b) => b,
            _ => &[],
        }
    }
    pub fn floats(&self) -> &[f32] {
        match self {
            Value::Floats(f) => f,
            _ => &[],
        }
    }
    pub fn words(&self) -> &[u32] {
        match self {
            Value::Words(w) => w,
            _ => &[],
        }
    }
    pub fn list(&self) -> &[Value] {
        match self {
            Value::List(l) => l,
            _ => &[],
        }
    }
    /// A list's first, or an empty list where there is none.
    pub fn first(&self) -> &Value {
        self.list().first().unwrap_or(&NONE)
    }
    /// A `map<text, …>`'s entries.
    pub fn entries(&self) -> impl Iterator<Item = (&str, &Value)> {
        self.list().iter().filter_map(|v| match v {
            Value::Pair(p) => Some((p.0.text(), &p.1)),
            _ => None,
        })
    }
    /// `x y z w`, `r g b a` and the like, as numbers in the order stored.
    pub fn vector<const N: usize>(&self) -> [f32; N] {
        let mut out = [0.0; N];
        if let Value::Map(m) = self {
            for (o, (_, v)) in out.iter_mut().zip(m) {
                *o = v.num();
            }
        }
        out
    }
}

/// The type layout as a file stores it: flat nodes with a depth, and a text
/// buffer their names point into (or into Unity's own shared one).
pub fn type_tree(r: &mut Reader) -> Result<TypeNode> {
    struct Flat {
        level: u8,
        node: TypeNode,
    }
    let count = r.count()?;
    let text_len = r.u32()? as usize;
    let mut raw = Vec::with_capacity(count);
    for _ in 0..count {
        r.u16()?;
        let level = r.u8()?;
        r.u8()?;
        let (kind, name, size) = (r.u32()?, r.u32()?, r.u32()? as i32);
        r.u32()?;
        let meta = r.u32()?;
        r.u64()?;
        raw.push((level, kind, name, size, meta));
    }
    let own = r.bytes(text_len)?;
    let text = |at: u32| -> Result<&str> {
        let (from, buf) = if at >> 31 == 1 {
            ((at & 0x7fff_ffff) as usize, COMMON.as_bytes())
        } else {
            (at as usize, own)
        };
        let rest = buf.get(from..).ok_or(ArtError::Damaged("type name"))?;
        let end = rest.iter().position(|b| matches!(b, 0 | b'\n' | b'\r')).unwrap_or(rest.len());
        std::str::from_utf8(&rest[..end]).map_err(|_| ArtError::Damaged("type name"))
    };
    let mut stack: Vec<Flat> = Vec::new();
    let close = |stack: &mut Vec<Flat>| {
        let done = stack.pop().expect("one to close");
        match stack.last_mut() {
            Some(parent) => parent.node.children.push(done.node),
            None => stack.push(done),
        }
    };
    for (level, kind, name, size, meta) in raw {
        while stack.last().is_some_and(|t| t.level >= level) {
            if stack.len() == 1 {
                return Err(ArtError::Damaged("type layout"));
            }
            close(&mut stack);
        }
        let node = TypeNode {
            kind: text(kind)?.to_owned(),
            name: text(name)?.into(),
            size,
            align: meta & ALIGN_AFTER != 0,
            children: Vec::new(),
        };
        stack.push(Flat { level, node });
    }
    while stack.len() > 1 {
        close(&mut stack);
    }
    stack.pop().map(|f| f.node).ok_or(ArtError::Damaged("type layout"))
}

pub fn read(node: &TypeNode, r: &mut Reader) -> Result<Value> {
    let mut align = node.align;
    let value = match (node.kind.as_str(), node.children.as_slice()) {
        ("string", _) => {
            let n = r.count()?;
            align = true;
            Value::Text(String::from_utf8_lossy(r.bytes(n)?).into_owned())
        }
        ("TypelessData", kids) => {
            let n = r.count()?;
            align |= kids.iter().any(|k| k.align);
            Value::Bytes(r.bytes(n)?.to_vec())
        }
        ("pair", [a, b]) => Value::Pair(Box::new((read(a, r)?, read(b, r)?))),
        (_, [array]) if array.kind == "Array" && array.children.len() == 2 => {
            align |= array.align;
            list(&array.children[1], r)?
        }
        (_, []) => scalar(node, r)?,
        (_, kids) => Value::Map(
            kids.iter().map(|k| Ok((k.name.clone(), read(k, r)?))).collect::<Result<_>>()?,
        ),
    };
    if align {
        r.align(4);
    }
    Ok(value)
}

fn list(item: &TypeNode, r: &mut Reader) -> Result<Value> {
    let n = r.count()?;
    let plain = item.children.is_empty() && !item.align;
    Ok(match (item.kind.as_str(), item.size) {
        (_, 1) if plain => Value::Bytes(r.bytes(n)?.to_vec()),
        ("float", _) if plain => Value::Floats(
            r.bytes(n * 4)?.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect(),
        ),
        (_, 4) if plain => Value::Words(
            r.bytes(n * 4)?.as_chunks::<4>().0.iter().map(|b| u32::from_le_bytes(*b)).collect(),
        ),
        _ => Value::List((0..n).map(|_| read(item, r)).collect::<Result<_>>()?),
    })
}

fn scalar(node: &TypeNode, r: &mut Reader) -> Result<Value> {
    let unsigned = node.kind.starts_with('U')
        || node.kind.starts_with("unsigned")
        || matches!(node.kind.as_str(), "bool" | "char" | "FileSize");
    Ok(match (node.kind.as_str(), node.size) {
        ("float", _) => Value::Num(f32::from_bits(r.u32()?).into()),
        ("double", _) => Value::Num(f64::from_bits(r.u64()?)),
        (_, 1) if unsigned => Value::Int(r.u8()?.into()),
        (_, 1) => Value::Int((r.u8()? as i8).into()),
        (_, 2) if unsigned => Value::Int(r.u16()?.into()),
        (_, 2) => Value::Int((r.u16()? as i16).into()),
        (_, 4) if unsigned => Value::Int(r.u32()?.into()),
        (_, 4) => Value::Int((r.u32()? as i32).into()),
        (_, 8) => Value::Int(r.i64()?),
        // An empty struct holds nothing.
        (_, 0 | -1) => Value::Map(Vec::new()),
        _ => return Err(ArtError::Unsupported("field type")),
    })
}
