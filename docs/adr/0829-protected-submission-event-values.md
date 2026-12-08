# ADR 0829 — Gönderim kancası ve olaylarında hassas değerleri koru

Durum: Kabul edildi

## Bağlam

Gönderim kancası yalnız etiket ve ek metadata değiştirebilir. Olaylar outbox'ta kalır ve eklentilere dağıtılır. Bu iki yüzeyin hassas yanıt içeriğine ihtiyacı yoktur.

## Karar

Gönderim yazıcısı yayındaki hassasiyet kurallarıyla tek bir olay projeksiyonu üretir. `submission.beforeSave` ve `submission.created` bu projeksiyonu alır. Hassas değerler `"[encrypted]"` işaretiyle temsil edilir. Gönderim doğrulaması ve dosya sahipliği özgün kanonik değerlerle çalışır. Bir hassas alan makbuz alıcısını belirliyorsa gönderim anındaki adres ayrı ve şifreli saklanır. Makbuz işçisi yalnız gönderim için açar ve denetim yazar. Anonimleştirme adresi temizler.

## Sonuçlar

Kanca etiket ve ek metadata yazabilir. Outbox ve kanca yükü hassas yanıtın veya dosya referansının içeriğini taşımaz. Tekrar satırlarının sırası ve açık alanlar korunur.
