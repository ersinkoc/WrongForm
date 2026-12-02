# ADR 0331 — Yükleme kaydını tenant ve dolduran oturumuna bağla

Durum: Kabul edildi

## Bağlam

Tus öğesi aktarım konumunu, dosya ise depolama adresini ve sahipliği taşır. Gönderim daha sonra dosyanın sahibini değiştirebilir.

## Karar

`core.files` ve `core.uploads` tenant RLS kullanır. Dosya, varsa ilk dolduran oturumunu `respondent_session_id` ile saklar. Dolduranın geçici sahipliği bu oturumun kimliğiyle eşleşir. Yükleme bir dolduran oturumu ya da bir yönetim kullanıcısıyla başlar.

Yükleme ile dosya aynı tenant'tadır. Dolduran yüklemesinde kayıt, dosyanın ilk oturumunu da eşlemek zorundadır. Depolama anahtarı tenant, yıl, ay ve dosya kimliğinden oluşur. Konum `0 ≤ offset_bytes ≤ length ≤ 2 GiB` kuralını taşır.

Uygulama rolü ilk aşamada okumaya, oluşturmaya ve aktarım konumunu yazmaya yetkilidir. Dosya durum geçişleri ve nesne yaşam döngüsü, doğrulanmış yükleme protokollerinin görevlerinde uygulanır.

## Sonuçlar

Yükleme başka tenant ya da oturumun dosyasına bağlanamaz. Nihai sahiplik değişikliği ilk oturum bilgisini kaybetmez.
