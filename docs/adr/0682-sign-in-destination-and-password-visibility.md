# ADR 0682 — Giriş hedefini ve parola görünürlüğünü belirt

Durum: Kabul edildi

## Bağlam

Kuruluş ve kurulum yönetimi aynı kimlik doğrulama formunu kullanır. Hedefin başlıktan anlaşılması ve yazılan parolanın yerinde kontrol edilebilmesi gerekir.

## Karar

Giriş ekranı güvenli dönüş yoluna göre kuruluş veya kurulum yönetimi başlığını ve diğer girişe geçişi gösterir. Parola alanı gizli açılır, klavyeyle gösterilip tekrar gizlenir. Görünürlük düğmesi alanın yanında kendi genişliğini kullanır. Etkin giriş yöntemleri aynı keşif uç noktasından gelir. Çıkış sonrası giriş başlığı kullanılan yönetim yüzeyini gösterir.

## Sonuçlar

Parola, e-posta bağlantısı, MFA ve dönüş yolları mevcut kimlik doğrulama akışını kullanır. Görünürlük denetimi gönderilen değeri değiştirmez.
