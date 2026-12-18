//! A bounds-checked cursor. Every read can fail, none can panic: the files are
//! not ours, and one may be half downloaded.

use crate::{ArtError, Result};

pub struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
    big: bool,
}

macro_rules! number {
    ($name:ident, $t:ty) => {
        pub fn $name(&mut self) -> Result<$t> {
            let raw = self.bytes(size_of::<$t>())?.try_into().expect("the length asked for");
            Ok(if self.big { <$t>::from_be_bytes(raw) } else { <$t>::from_le_bytes(raw) })
        }
    };
}

impl<'a> Reader<'a> {
    pub fn big(data: &'a [u8]) -> Self {
        Self { data, pos: 0, big: true }
    }
    pub fn little(data: &'a [u8]) -> Self {
        Self { data, pos: 0, big: false }
    }
    pub fn pos(&self) -> usize {
        self.pos
    }
    pub fn left(&self) -> usize {
        self.data.len().saturating_sub(self.pos)
    }
    pub fn align(&mut self, to: usize) {
        self.pos = self.pos.next_multiple_of(to);
    }
    pub fn skip(&mut self, n: usize) -> Result<()> {
        self.bytes(n).map(|_| ())
    }
    pub fn bytes(&mut self, n: usize) -> Result<&'a [u8]> {
        let end = self.pos.checked_add(n).ok_or(ArtError::Damaged("length"))?;
        let out = self.data.get(self.pos..end).ok_or(ArtError::Damaged("length"))?;
        self.pos = end;
        Ok(out)
    }
    pub fn cstr(&mut self) -> Result<&'a str> {
        let rest = self.data.get(self.pos..).ok_or(ArtError::Damaged("text"))?;
        let len = rest.iter().position(|b| *b == 0).ok_or(ArtError::Damaged("text"))?;
        self.pos += len + 1;
        std::str::from_utf8(&rest[..len]).map_err(|_| ArtError::Damaged("text"))
    }
    /// A list length: never more than the bytes left, since no item is empty.
    pub fn count(&mut self) -> Result<usize> {
        let n = self.u32()? as usize;
        if n > self.left() {
            return Err(ArtError::Damaged("count"));
        }
        Ok(n)
    }
    number!(u8, u8);
    number!(u16, u16);
    number!(u32, u32);
    number!(u64, u64);
    number!(i64, i64);
}
