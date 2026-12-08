# ADR 0790 — Akışta yanıt sınıflandırması

Durum: Kabul edildi

## Bağlam

Bir akış, formun yayımlanmış sınıflandırma etiketine göre yanıtı uygun kola yönlendirebilmelidir.

## Karar

Adım güncel içerik revizyonunun geçerli sınıfı varsa onu kullanır. Yoksa aynı formun mevcut gizlilik denetimli AI ağ geçidinden ayrı işte sınıflandırma ister. Yayın sahibinin güncel AI, yanıt okuma ve akış yönetim yetkileri gerekir. Sonuç kabul edilmeden önce içerik revizyonu ve etkin adım yeniden doğrulanır.

## Sonuçlar

Akış sonucuna yalnız yayımlanmış etiket anahtarı girer. Ham yanıt ve model metni iş kaydına veya akış geçmişine yazılmaz.
