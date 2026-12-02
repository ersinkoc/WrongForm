# ADR 0295 — Editörde AI komutu ve kayıt makbuzu

Durum: Kabul edildi

## Bağlam

Kullanıcı klavyeden veya araç çubuğundan değişiklik isteyebilir. Öneri incelenirken başka bir oturum taslağı düzenleyebilir. Ağ kesildiğinde bekleyen kaydın sonucunu arayüzün bilmesi gerekir.

## Karar

Form düzenleme ve AI kullanma izni olan kullanıcı düğme veya Cmd/Ctrl+K ile komutu açar. Açılıştaki seçim komutun kapsamıdır. Kaydedilmemiş taslak varken yeni istek ve onay bekler. Akış durdurulabilir ve pencerenin kapanması akışı iptal eder.

İnceleme açık kaldığı sürece kabul işlemi makbuzla sonuçlanır. Taslak kuyruğu onayı ve uzak geçmişi işledikten sonra sonucu alıcıya bildirir. Kalıcı olmayan bağlantı kesintisinde kuyruk bekler. Açık inceleme makbuzdaki retleri işlem bazında gösterir. Taslak yeniden eşitlenir ve makbuz bilinmiyorsa inceleme sonucu belirsiz olarak gösterir.

## Sonuçlar

Başarılı kabul normal geri alma geçmişine girer. Kullanıcı reddedilen işlemi çıkarıp kalan geçerli seçimi yeniden onaylayabilir. Onaydan önce pencerenin kapanması taslağı değiştirmez.
