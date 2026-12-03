# ADR 0356 — ClamAV akış protokolü ve eklenti sınırı

Durum: Kabul edildi

## Bağlam

Karantinadaki dosyanın baytları yerel veya özel nesne deposunda olabilir. ClamAV TCP soketi yetkilendirme veya şifreleme sunmaz.

## Karar

Sunucu, kurulumun güvenilir ClamAV adresine `zINSTREAM` ile bağlanır. En çok 1 MiB'lik bayt parçaları dört baytlık big-endian uzunlukla gönderilir. Sıfır uzunluk bitişi belirtir. Yalnız eksiksiz aktarımdan sonraki NUL ile biten `OK` ve `FOUND` yanıtları geçerli sayılır. Ağ, protokol hatası ve 30 saniyelik toplam zaman aşımı taramayı başarısız kılar.

SDK, yalnız sunucunun eşlediği çekirdek eklentiye `ctx.antivirus.scanClamAv` verir. Eklenti doğrulanmış kurulum ayarlarıyla `clamav` tarayıcısını kaydeder. Bu yetki ClamAV akış protokolüyle sınırlıdır. Bkz. [ClamD protokolü](https://docs.clamav.net/manual/Usage/ClamdProtocol.html).

## Sonuçlar

Kurulum, taramayı ayrı ve özel ağdaki daemon ile yapabilir. Dosya akışı bağlantı kesintisinde iptal edilir. Bağlantı yetkisi yalnız eşlenen çekirdek tarayıcıya aittir.
