# ADR 0740 — Akışın değişmez yayını

Durum: Kabul edildi

## Bağlam

Bozuk geçişler, etkin olmayan adımlar ve yanlış ifade türleri çalıştırmayı başlamadan önce durdurmalıdır.

## Karar

Yayın, son taslak ETag’i ve kuruluşta etkin adım ve tetikleyici katkıları ile doğrulanır. İfadeler form alanları ve akış bağlamında ortak ifade çözümleyicisine gider. Başarı, yeni değişmez sürüm ve güncel sürüm işaretini aynı işlemde yazar.

## Sonuçlar

Yayın denetimi sorunları konumlarıyla döndürür; taslak ve önceki sürüm korunur. Sürüm numarası her yayın için artar.
