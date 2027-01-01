//! The pair list of `physics_move_character`, through a real `Engine`: one entry per pair of
//! colliders, tiles included. The scenes are in `support/character.rs`. Native only.

#![cfg(feature = "physics2d")]
#![allow(
    clippy::bool_assert_comparison,
    reason = "diff hygiene rejects a new assert! line"
)]

use gwen_core::physics2d::Physics2DError;

#[path = "support/character.rs"]
#[allow(dead_code, reason = "the walks of the other character tests")]
mod character;
use character::*;

/// The words before the pair list: 17 of the queries, then 16 bodies of 6.
const PAIRS_AT: usize = 17 + 16 * 6;
const CHUNK: u32 = 0x8000_0001;

/// The 8 first words but the address, the list of bodies, then each pair as its 11 words.
type Answer = (Vec<u32>, Vec<u32>, Vec<Vec<u32>>);

/// A move of `(dx, 0)` with `bits` in word 6: 2 for the bodies, 4 for the pairs.
fn answer(scene: &mut Scene, hero: u32, dx: f32, bits: f32) -> Result<Answer, Physics2DError> {
    let mut numbers = scene.numbers(dx, 0.0);
    numbers[6] = bits;
    let buffer = scene.engine.physics_get_query_buffer_ptr();
    // SAFETY: the query buffer of a live engine is at least 17 words, none referenced.
    let words = unsafe { std::slice::from_raw_parts_mut(buffer, 7) };
    words.copy_from_slice(&numbers.map(f32::to_bits));
    let answer = scene.engine.physics_move_character(hero);
    assert_eq!(answer.is_ok(), true, "bits {bits}: {answer:?}");
    let answer = answer?;
    // SAFETY: the answer is in the query buffer of this live engine, which is 17 words or more.
    let words = unsafe { std::slice::from_raw_parts(answer, 10) };
    // Without bit 2, word 6 still holds the number written there.
    let count = if bits % 4.0 >= 2.0 {
        words[6] as usize
    } else {
        0
    };
    // SAFETY: `count` entries of 6 words follow the 17 query words, in the same allocation.
    let bodies = unsafe { std::slice::from_raw_parts(answer.add(17), 6 * count) };
    let mut pairs = Vec::new();
    if bits >= 4.0 {
        let address = answer.wrapping_add(PAIRS_AT) as usize as u32;
        assert_eq!(words[9], address, "the pairs are after the bodies");
        assert_eq!(words[8] <= 32, true, "count {}", words[8]);
        // SAFETY: `words[8]` entries of 11 words follow the bodies, in the same allocation.
        let list =
            unsafe { std::slice::from_raw_parts(answer.add(PAIRS_AT), 11 * words[8] as usize) };
        pairs = list.chunks(11).map(<[u32]>::to_vec).collect();
    }
    Ok((words[..7].to_vec(), bodies.to_vec(), pairs))
}

/// A tile: a collider of a chunk over `x`, its top at y = 0.
fn tile(scene: &mut Scene, x: (f32, f32)) -> Fallible {
    let handle = scene
        .engine
        .physics_load_tilemap_chunk_body(1, CHUNK, 0.0, 0.0)?;
    let (half, middle) = ((x.1 - x.0) / 2.0, (x.0 + x.1) / 2.0);
    scene.boxed(handle, (half, 0.5), (middle, -0.5), 0, (0, (EVERY, EVERY)))
}

/// 20 blocks over the hero, a wall it walks into, a floor half a block and half a tile.
fn crowd(bits: f32) -> Result<Answer, Physics2DError> {
    let mut scene = Scene::new(1.0, 1.0, 1.0, 9.81)?;
    for k in 0..20 {
        let x = -0.3 + 0.03 * k as f32;
        scene.block((x, x + 0.025), (1.02, 1.1))?;
    }
    scene.block((0.5, 0.7), (0.0, 1.0))?;
    scene.block((0.0, 5.0), (-1.0, 0.0))?;
    tile(&mut scene, (-5.0, 0.0))?;
    let hero = scene.hero(Shape::Box, 0.0, REST)?;
    answer(&mut scene, hero, 0.3, bits)
}

#[test]
fn the_list_of_bodies_is_the_same_with_the_pair_list() -> Fallible {
    let (words, bodies, _) = crowd(2.0)?;
    let (with, same, pairs) = crowd(6.0)?;
    assert_eq!(words[6], 16, "the list of bodies is full");
    assert_eq!((with, same), (words, bodies));
    assert_eq!(pairs.len() > 16, true, "{} pairs", pairs.len());
    Ok(())
}

#[test]
fn the_thirty_third_pair_is_cut_and_the_ground_stays() -> Fallible {
    // A wall of many colliders against the hero, and a ground whose slot sorts after it.
    for chunk in [false, true] {
        for walls in [31u32, 32] {
            let mut scene = Scene::new(1.0, 1.0, 1.0, 9.81)?;
            let (wall, handle) = scene.body(0, 0.31, 0.0)?;
            for k in 0..walls {
                let place = (0.0, 0.05 + 0.028 * k as f32);
                scene.boxed(handle, (0.005, 0.01), place, k, (0, (EVERY, EVERY)))?;
            }
            let ground = if chunk {
                tile(&mut scene, (-5.0, 5.0))?;
                CHUNK
            } else {
                scene.floor()?
            };
            let hero = scene.hero(Shape::Box, 0.0, REST)?;
            let (_, _, pairs) = answer(&mut scene, hero, 0.0, 4.0)?;
            let of = |slot: u32| pairs.iter().filter(|pair| pair[0] == slot).count();
            let want = (32.min(walls as usize + 1), 1);
            assert_eq!(
                (pairs.len(), of(ground)),
                want,
                "{walls} walls, {chunk} chunk"
            );
            assert_eq!(of(wall), want.0 - 1, "{walls} walls, {chunk} chunk");
        }
    }
    Ok(())
}

#[test]
fn word_six_takes_0_to_7() -> Fallible {
    let mut scene = Scene::new(1.0, 1.0, 1.0, 9.81)?;
    scene.floor()?;
    let hero = scene.hero(Shape::Box, 0.0, REST)?;
    for value in [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 4.5] {
        let mut numbers = scene.numbers(0.0, 0.0);
        numbers[6] = value;
        let answer = scene.call(hero, numbers);
        let got = match answer {
            Ok(_) => ("OK", ""),
            Err(err @ Physics2DError::InvalidQuery { field, .. }) => (err.code(), field),
            Err(err) => (err.code(), ""),
        };
        let refused = value > 7.0 || value.fract() != 0.0;
        let want = if refused {
            ("PHYSICS2D:INVALID_QUERY", "was_grounded")
        } else {
            ("OK", "")
        };
        assert_eq!(got, want, "{value}");
    }
    Ok(())
}
