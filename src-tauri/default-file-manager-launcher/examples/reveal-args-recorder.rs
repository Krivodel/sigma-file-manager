// SPDX-License-Identifier: GPL-3.0-or-later
// License: GNU GPLv3 or later. See the license file in the project root for more information.
// Copyright © 2021 - present Aleksey Hoffman. All rights reserved.

// Test fixture only; not embedded or distributed with Sigma.
use std::io::Write;
fn main() {
    let output = std::env::var_os("SIGMA_TEST_LAUNCH_CAPTURE").expect("test capture path");
    let arguments: Vec<String> = std::env::args().skip(1).collect();
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(output)
        .unwrap();
    writeln!(file, "{}", serde_json::to_string(&arguments).unwrap()).unwrap();
}
