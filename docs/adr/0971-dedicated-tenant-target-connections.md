# ADR 0971 — Özel kuruluş hedefinin bağlantı denetimi

Durum: Kabul edildi

## Bağlam

Kuruluşun birincildeki hedef adı bağlantı adresi taşımaz. Özel veritabanının yanlışlıkla birincili veya farklı yetkiyle çalışan havuzları seçmesi önlenmelidir.

## Karar

Kurulum `databaseTargets[ref]` altında `installationUrl`, `url`, `platformUrl` ve isteğe bağlı `poolSize` tanımlar. `wrongform tenant-database inspect --config-file <yol> --tenant <kimlik>` birincildeki hedefi okur. Özel hedef için iki çalışma rolü ve kurulum bağlantısı aynı veritabanına gitmelidir. PostgreSQL transaction kilidi hedefin birincilden ayrı olduğunu kanıtlar. Tanımsız hedef belirgin hata verir.

## Sonuçlar

Komut hazırlığı salt okunur denetler. Çıktı bağlantı adresi veya parola taşımaz. Hedefe trafik yönlendirme ve kuruluş verisi aktarma ayrı adımlarda başlatılır.
