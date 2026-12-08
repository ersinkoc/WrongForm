# ADR 0945 — Yanıt başvurularını özel kimlik dizininde doğrulama

Durum: Kabul edildi

## Bağlam

Yanıt olayları, düzeltme istekleri, belgeler, silme hedefleri ve yanıt içgörüleri yanıt kimliğine ve kuruluşuna birlikte başvurur. Geçişten sonra bölüm tarihi bu başvurulara eklenmemelidir.

## Karar

Doğrulanan yanıt kopyası hazırken bakım komutu, her ilişkide `core.submission_keys (tenant_id, id)` başvurusunu mevcut silme kuralıyla ekler. Her kısıt kısa bir işlemde yeni yazımlar için etkinleşir ve ayrı işlemde var olan kayıtları doğrular. Önceki özel yanıt olayı tablosu ve ondan ayrılan varsayılan bölüm varsa onların başvuruları da hazırlanır.

## Sonuçlar

Etkin yanıt tablosuna başvuran mevcut kısıtlar kesime kadar korunur. Uygulama özel kimlik dizinini doğrudan okuyamaz. Tanınmayan gelen başvuru operatör komutunu durdurur.
