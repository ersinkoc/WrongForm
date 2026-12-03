# libphonenumber phone metadata

Copyright (C) 2009 The Libphonenumber Authors. The derived data in
`src/international-phones.ts` is available under the Apache License, Version
2.0. The license text accompanies the package as `LICENSE-libphonenumber`.

The source is `resources/PhoneNumberMetadata.xml` from libphonenumber v9.0.44.
Its SHA-256 is `92ad96b290d62b0d391d49fc41f7c7b98d2bcb256f1ad4b555c5c32aef7c9e2d`.
[Versioned upstream metadata](https://github.com/google/libphonenumber/blob/v9.0.44/resources/PhoneNumberMetadata.xml).

The derived table keeps the two-letter region and country calling code, the
whitespace-normalized `generalDesc/nationalNumberPattern`, and the numeric
`nationalPrefix` when supplied. It uses the first matching national example
from mobile, fixed line, VoIP, and toll-free examples in that order. Entries
are ordered by region. Optional groups use an equivalent empty
alternative so the patterns run in WrongForm's bounded matcher. The WrongForm
catalogue supplies the NANP and Türkiye
formats separately.
