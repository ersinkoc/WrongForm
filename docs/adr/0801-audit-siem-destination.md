# ADR 0801 — Dış denetim hedefi

Durum: Kabul edildi

## Bağlam

Kurulumlar denetim zincirini kendi operasyon ekranında doğrulayabilir ve JSONL dosyasını yerelde işleyebilir. Dış SIEM teslimi kuruluş kapsamına tabi denetim verisini kurulumun dışına taşır.

## Karar

Kurulum sahibi denetim zincirini, zamanlanmış yerel doğrulamayı ve JSONL dışa aktarımını seçti. Uzak hedeflere otomatik denetim teslimi bu fazın kapsamı dışındadır.

## Sonuçlar

Denetim kayıtları kurulumda kalır. Kurulum yöneticisi seçilen kuruluşun zincirini JSONL olarak alabilir ve dosyayı çevrimdışı doğrulayabilir.
