# ADR 0341 — Dolduran aktarımını doğrulanmış özel dosyaya tamamla

Durum: Kabul edildi

## Bağlam

Tus ofseti özgün yükleme boyutunu gösterir. Doldurana dönen dosya referansı, temizlenip kalıcı nesneye yazılan içeriğin türünü ve boyutunu taşımalıdır.

## Karar

Tam konuma ulaşan aktarım tenant ve oturum kilidi altında son kez denetlenir. Tür saptama, alan kabulü ve görsel metaverisi temizliği tamamlanınca `file.beforeAccept` çalışır. Kanca izin verirse özel `fil_` nesnesi akışla yazılır ve SHA-256 aynı yazmada hesaplanır. Nesnenin boyutu, türü, özeti ve dosya durumu aynı PostgreSQL işleminde onaylanır. Kopan işlem ofseti de geri alır. Sonraki yazma geçici nesneyi veritabanındaki ofsetten sürdürür.

İçerik veya kanca reddi `rejected` olur. Kabul `clean`, kanca karantinası `quarantined` döner. `file.uploaded` ve ilgili terminal olayları aynı outbox işlemine bağlanır. `HEAD` ve başarılı son aktarım, yalnız `clean` veya `quarantined` dosya için `X-WF-File-Id`, `X-WF-File-Type`, `X-WF-File-Size` ve `X-WF-File-Status` döndürür. Reddedilen dosyanın durumunu `HEAD` belirtir.

Varsayılan Compose kurulumunda `storage-local` çekirdek eklentidir. Ayrı özel volume `/var/lib/wrongform-files` yoluna yazılır. Yerel komut kurulumun ayar dizini altında `files` kullanır. `storage.localRoot` ve `WRONGFORM_STORAGE_LOCAL_ROOT` mutlak yolu geçersiz kılabilir.

## Sonuçlar

İstemci ağ kesintisinden sonra saklanan dosya referansını `HEAD` ile bulur. Orijinal ve temizlenmiş boyutlar farklı olsa da protokol ofseti değişmez.
