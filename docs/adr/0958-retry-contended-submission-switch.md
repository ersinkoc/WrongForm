# ADR 0958 — Canlı yazımla çakışan yanıt tablosu geçişi

Durum: Kabul edildi

## Bağlam

10 milyon yanıtlık provada kopya ve yabancı anahtarlar doğrulandı. Canlı yazım, son adımın `NOWAIT` kilidini aynı anda tuttu ve PostgreSQL işlemi `55P03` ile geri aldı.

## Karar

CLI tam kopya doğrulamasından sonra geçişi ayrı işlemlerde dener. Yalnız `55P03` hatası yeniden denenir. Denemeler arasında kilit tutulmaz. En fazla sekiz deneme yapılır. Yeniden denemeler 900 ms içinde planlanır. PostgreSQL her denemede kısa sorgu zaman aşımını ve hazır tablo denetimlerini uygular. Süren çakışma `partition.submission_cutover_busy` döndürür.

## Sonuçlar

Geçici bir yazım kilidinden sonra komut aynı doğrulanmış kopyayı kullanabilir. Aynalama sürerken etkin tablo erişilebilir kalır. Diğer hatalar olağan hata yoluyla döner.
